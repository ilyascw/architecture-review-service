BEGIN;
CREATE SCHEMA IF NOT EXISTS archreview;

CREATE TABLE IF NOT EXISTS archreview.review_results (
    run_id text PRIMARY KEY CHECK (run_id ~ '^review-[0-9a-f]{48}$'),
    repository text NOT NULL,
    payload json NOT NULL CHECK (json_typeof(payload) = 'object' AND octet_length(payload::text) <= 262144),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS review_results_created_at ON archreview.review_results (created_at);
GRANT USAGE ON SCHEMA archreview TO archreview_api, archreview_worker;
GRANT SELECT ON archreview.review_results TO archreview_api;
GRANT INSERT (run_id, repository, payload) ON archreview.review_results TO archreview_worker;
COMMIT;
