import { execFile } from "node:child_process"
import { mkdir, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { promisify } from "node:util"
import type { Citation, ReviewRequest, Revisions } from "../../contracts"

const exec = promisify(execFile)
const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true })
const maxBlob = 256 * 1024

export class SourceError extends Error {}

// Never expose project agent instructions, credentials or private key material to the model.
function restricted(path: string) {
  return /(?:^|\/)(?:\.env(?:\.[^/]*)?|\.npmrc|\.pypirc|\.netrc|credentials|id_rsa|id_ed25519|AGENTS\.md|CLAUDE\.md|opencode\.jsonc?|\.opencode|\.agents|\.claude)(?:\/|$)|\.(?:pem|key|p12|pfx)$/i.test(path)
}

export function unsafeContent(value: string) {
  return /-----BEGIN (?:RSA |OPENSSH |EC |DSA )?PRIVATE KEY-----|gh[pousr]_[A-Za-z0-9]{36}|AKIA[A-Z0-9]{16}|sk-[A-Za-z0-9]{40,}/.test(value)
}

export class GitSource {
  readonly path: string

  constructor(path: string) {
    this.path = resolve(path)
  }

  private async git(args: string[], maxBuffer = 1024 * 1024, input?: string, timeout = 30000) {
    const task = exec("git", [
      "-c", "core.hooksPath=/dev/null", "-c", "http.followRedirects=false", "-C", this.path, ...args,
    ], {
      timeout, maxBuffer: Math.max(1024, maxBuffer), encoding: "buffer",
      env: {
        PATH: "/usr/local/bin:/usr/bin:/bin",
        GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_TERMINAL_PROMPT: "0", GIT_ALLOW_PROTOCOL: "https",
      },
    })
    task.child.stdin?.on("error", () => {})
    task.child.stdin?.end(input)
    try {
      const { stdout } = await task
      if (stdout.length > maxBuffer) throw new SourceError("Git output exceeded its limit")
      return stdout
    } catch {
      throw new SourceError(`Git ${args[0]} failed or exceeded its limits`)
    }
  }

  static async fetch(path: string, request: ReviewRequest): Promise<GitSource> {
    const source = new GitSource(path)
    await source.git(["init", "--bare", "--template="])
    await source.git([
      "fetch", "--no-tags", "--no-recurse-submodules",
      `https://github.com/${request.repository}.git`, `${request.base_sha}:refs/review/base`,
      `refs/pull/${request.pull_number}/head:refs/review/head`,
    ], 1024 * 1024, undefined, 90000)
    if ((await source.git(["rev-parse", "refs/review/head"])).toString().trim() !== request.head_sha) {
      throw new SourceError("PR head changed before fetch")
    }
    return source
  }

  async diff(request: Revisions): Promise<string> {
    const base = (await this.git(["merge-base", request.base_sha, request.head_sha])).toString().trim()
    return (await this.git([
      "diff", "--no-ext-diff", "--no-textconv", "--no-renames", base, request.head_sha, "--",
    ], maxBlob)).toString("utf8")
  }

  async changedPaths(request: Revisions): Promise<string[]> {
    const base = (await this.git(["merge-base", request.base_sha, request.head_sha])).toString().trim()
    const names = await this.git(["diff", "--name-only", "--no-renames", "-z", base, request.head_sha, "--"], maxBlob)
    return text.decode(names).split("\0").filter(Boolean)
  }

  async materialize(revision: string, destination: string): Promise<void> {
    const entries = await this.git(["ls-tree", "-rz", revision], 8 * 1024 * 1024, undefined, 10000)
    let paths: { path: string; oid: string }[]
    try {
      paths = text.decode(entries).split("\0").flatMap((entry) => {
        const match = /^(?:100644|100755) blob ([a-f0-9]{40})\t([\s\S]+)$/.exec(entry)
        if (!match) return []
        if (restricted(match[2])) return []
        const parts = match[2].split("/")
        if (parts.some((part) => ["", ".", "..", ".git"].includes(part.toLowerCase()))) {
          throw new SourceError("invalid path in repository tree")
        }
        return [{ path: join(destination, ...parts), oid: match[1] }]
      })
    } catch (error) {
      if (error instanceof SourceError) throw error
      throw new SourceError("repository path is not UTF-8")
    }
    await mkdir(destination)
    if (!paths.length) return
    const ids = paths.map(({ oid }) => oid).join("\n") + "\n"
    const sizes = (await this.git(["cat-file", "--batch-check=%(objectsize)"], 1024 * 1024, ids))
      .toString().trim().split("\n").map(Number)
    const size = sizes.reduce((sum, value) => sum + value, 0)
    if (sizes.length !== paths.length || !Number.isSafeInteger(size) || size > 320 * 1024 * 1024) {
      throw new SourceError("invalid snapshot size or repository snapshot exceeds 320 MiB")
    }
    // Bound each Git response independently of the overall checkout size.
    for (let first = 0; first < paths.length;) {
      let end = first, bytes = 0
      do {
        bytes += sizes[end++]
      } while (end < paths.length && bytes + sizes[end] <= 16 * 1024 * 1024)
      const batch = paths.slice(first, end).map(({ oid }) => oid).join("\n") + "\n"
      const objects = await this.git(["cat-file", "--batch"], bytes + 80 * (end - first), batch)
      let offset = 0
      for (let index = first; index < end; index++) {
        const { path, oid } = paths[index]
        const length = sizes[index]
        const header = Buffer.from(`${oid} blob ${length}\n`)
        if (!objects.subarray(offset, offset + header.length).equals(header)) {
          throw new SourceError("invalid Git blob header")
        }
        const start = offset + header.length
        offset = start + length + 1
        if (objects[offset - 1] !== 10) throw new SourceError("incomplete Git blob")
        if (unsafeContent(objects.subarray(start, offset - 1).toString("latin1"))) continue
        await mkdir(dirname(path), { recursive: true })
        try {
          await writeFile(path, objects.subarray(start, offset - 1), { flag: "wx", mode: 0o444 })
        } catch {
          throw new SourceError("could not create the repository snapshot")
        }
      }
      first = end
    }
  }

  async readBaseContext(revision: string, path: string): Promise<string | null> {
    if (restricted(path)) throw new SourceError("Restricted source")
    const content = await this.readFile(revision, path)
    if (content && unsafeContent(content)) throw new SourceError("Restricted content")
    return content
  }

  async readFile(revision: string, path: string): Promise<string | null> {
    const entry = (await this.git([
      "--literal-pathspecs", "ls-tree", "-z", revision, "--", path,
    ], 1024)).toString()
    if (!entry) return null
    const match = /^(?:100644|100755) blob ([a-f0-9]{40})\t([\s\S]+)\0$/.exec(entry)
    if (!match || match[2] !== path) throw new SourceError("source is not a regular Git blob")
    const blob = await this.git(["cat-file", "blob", match[1]], maxBlob)
    try {
      return text.decode(blob)
    } catch {
      throw new SourceError("source is not UTF-8 text")
    }
  }

  async confirm(revision: string, citation: Citation): Promise<void> {
    const source = await this.readFile(revision, citation.path)
    if (source === null) throw new SourceError("source is not a regular Git blob")
    const lines = source.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/)
    if (!lines[citation.line - 1]?.includes(citation.quote)) {
      throw new SourceError("evidence quote does not match the pinned source")
    }
  }
}
