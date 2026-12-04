import { createHash } from "node:crypto"
import { z } from "zod"
import { ReviewDependencyUnavailable, type JobState, type ReviewJobs } from "../application/reviews"
import type { ReviewRequest } from "../contracts"

export class KubernetesError extends ReviewDependencyUnavailable {
  constructor(readonly status: number) {
    super("Kubernetes unavailable")
  }
}

type KubernetesRequest = (path: string, job?: object) => Promise<unknown>

export async function kubernetesRequest(): Promise<KubernetesRequest> {
  const serviceAccount = "/var/run/secrets/kubernetes.io/serviceaccount"
  const ca = await Bun.file(`${serviceAccount}/ca.crt`).text()
  return async (path, job) => {
    const token = (await Bun.file(`${serviceAccount}/token`).text()).trim()
    const response = await fetch(`https://kubernetes.default.svc${path}`, {
      method: job ? "POST" : "GET",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: job ? JSON.stringify(job) : undefined,
      tls: { ca }, redirect: "error", signal: AbortSignal.timeout(10000),
    }).catch(() => { throw new KubernetesError(503) })
    if (!response.ok) {
      await response.body?.cancel()
      throw new KubernetesError(response.status)
    }
    return response.json()
  }
}

const jobSchema = z.object({
  metadata: z.object({ annotations: z.record(z.string(), z.string()).optional() }),
  status: z.object({
    conditions: z.array(z.object({ type: z.string(), status: z.string() })).optional(),
    active: z.number().optional(),
  }).optional(),
})

export class Jobs implements ReviewJobs {
  private readonly path: string

  constructor(
    private readonly kubernetes: KubernetesRequest,
    namespace: string,
    private readonly workerImage: string,
    private readonly model: string,
    private readonly modelSecret: string,
  ) {
    this.path = `/apis/batch/v1/namespaces/${encodeURIComponent(namespace)}/jobs`
  }

  async create(request: ReviewRequest, callerRun: string): Promise<string> {
    const requestJson = JSON.stringify(request)
    const identity = [requestJson, callerRun, this.workerImage, this.model].join("\n")
    const name = "review-" + createHash("sha256").update(identity).digest("hex").slice(0, 48)
    try {
      await this.kubernetes(this.path, this.spec(name, request.repository, requestJson))
    } catch (error) {
      if (!(error instanceof KubernetesError) || error.status !== 409) throw error
    }
    return name
  }

  async state(name: string, repository: string): Promise<JobState | null> {
    let job: z.infer<typeof jobSchema>
    try {
      job = jobSchema.parse(await this.kubernetes(`${this.path}/${name}`))
    } catch (error) {
      if (error instanceof KubernetesError && error.status === 404) return null
      throw error
    }
    if (job.metadata.annotations?.["archreview/repository"] !== repository) return null
    const conditions = new Set(job.status?.conditions?.filter(({ status }) => status === "True").map(({ type }) => type))
    if (conditions.has("Failed")) return "failed"
    if (conditions.has("Complete")) return "succeeded"
    return job.status?.active ? "running" : "queued"
  }

  private spec(name: string, repository: string, requestJson: string): object {
    return {
      apiVersion: "batch/v1",
      kind: "Job",
      metadata: { name, annotations: { "archreview/repository": repository } },
      spec: {
        backoffLimit: 0, activeDeadlineSeconds: 360, ttlSecondsAfterFinished: 86400,
        template: { spec: {
          automountServiceAccountToken: false,
          restartPolicy: "Never",
          securityContext: {
            runAsNonRoot: true, runAsUser: 65532, runAsGroup: 65532, fsGroup: 65532,
            seccompProfile: { type: "RuntimeDefault" },
          },
          volumes: [{ name: "tmp", emptyDir: { sizeLimit: "512Mi" } }],
          containers: [{
            name: "review",
            image: this.workerImage,
            command: ["bun", "--no-env-file", "src/worker.ts"],
            securityContext: {
              allowPrivilegeEscalation: false, readOnlyRootFilesystem: true,
              capabilities: { drop: ["ALL"] },
            },
            resources: {
              requests: { cpu: "250m", memory: "256Mi", "ephemeral-storage": "256Mi" },
              limits: { cpu: "1", memory: "768Mi", "ephemeral-storage": "512Mi" },
            },
            volumeMounts: [{ name: "tmp", mountPath: "/tmp" }],
            env: [
              { name: "REVIEW_REQUEST", value: requestJson },
              { name: "REVIEW_RUN_ID", value: name },
              { name: "REVIEW_MODEL", value: this.model },
              {
                name: "REVIEW_DATABASE_URL",
                valueFrom: { secretKeyRef: { name: "archreview-db", key: "REVIEW_DATABASE_URL" } },
              },
              {
                name: "OPENCODE_API_KEY",
                valueFrom: { secretKeyRef: { name: this.modelSecret, key: "OPENCODE_API_KEY" } },
              },
            ],
          }],
        } },
      },
    }
  }
}
