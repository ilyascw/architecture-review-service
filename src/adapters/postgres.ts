import { SQL } from "bun"
import { ReviewDependencyUnavailable, type ReviewResultReader } from "../application/reviews"
import type { ReviewResult } from "../contracts"

export class Results implements ReviewResultReader {
  private readonly sql: SQL

  constructor(dsn: string) {
    this.sql = new SQL(dsn, { max: 4, connectionTimeout: 5, idleTimeout: 20 })
  }

  async save(runId: string, repository: string, result: ReviewResult): Promise<void> {
    const payload = JSON.stringify(result)
    if (Buffer.byteLength(payload) > 256 * 1024) throw new Error("review result exceeds its size limit")
    await this.sql.begin(async (sql) => {
      await sql`SET LOCAL statement_timeout = 5000`
      await sql`
        INSERT INTO archreview.review_results (run_id, repository, payload)
        VALUES (${runId}, ${repository}, ${payload}::text::json)
        ON CONFLICT DO NOTHING
      `
    })
  }

  async get(runId: string, repository: string): Promise<ReviewResult | null> {
    return this.sql.begin(async (sql) => {
      await sql`SET LOCAL statement_timeout = 5000`
      const [row] = await sql<{ payload: ReviewResult }[]>`
        SELECT payload FROM archreview.review_results
        WHERE run_id = ${runId} AND repository = ${repository}
      `
      return row?.payload ?? null
    }).catch((error: unknown) => {
      if (error instanceof SQL.SQLError) {
        throw new ReviewDependencyUnavailable("review database unavailable", { cause: error })
      }
      throw error
    })
  }

  async close(): Promise<void> {
    await this.sql.close()
  }
}
