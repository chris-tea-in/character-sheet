# Development

Install dependencies with `npm ci`. For a public clone without restricted reference data, use `PUBLIC_BUILD_MODE=1 npm run dev` or `PUBLIC_BUILD_MODE=1 npm run build`.

Run `npm run test` and `npm run typecheck:functions` before review. Full builds require separately authorized source data.

## Cloud checks

Use Node 24. Check the workspace instructions, branch and data source first.
In a full editing checkout with the private data link in place, leave
`PUBLIC_BUILD_MODE` unset and run `npm run build`, `npm test -- --maxWorkers=3`
and `npm run typecheck`. Public mode writes empty files into `public/data/`.
Use a separate clean checkout for those checks.

For a release, follow [the deployment guide](../AGENTS.md#step-11-deployment).
The hosted workflow builds from the two remote main branches. Local changes
and open PRs are excluded.
