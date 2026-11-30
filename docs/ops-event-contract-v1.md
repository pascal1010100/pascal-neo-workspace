# Ops Event Contract v1

Phase 01: additive contract and identity map only. No live adapter wiring, database, secrets or deployment. Base: PR #8 branch; PR #9 remains independent.

## Invariants
Authenticate raw bytes before parsing; reject bodies over 1 MiB (proposed initial limit, review provider requirements); validate provider-specific schema at runtime. Unknown identities are ignored. Use immutable provider IDs, never repository names as IDs. Delivery key is provider + delivery ID; storage must enforce uniqueness. Supabase polling requires a stable observation ID. Receipt time is not occurrence time. Compare only comparable signals within the same project and stream; unknown/equal times require reconciliation. Do not store raw payloads or secrets by default.

## Map reconciliation
11 entries: eight existing Notion identities checked, three added (Spiral, Taylor, Taller Caos). GitHub confirms numeric IDs for all three. Spiral Notion GitHub repo ID currently contains owner/name instead of numeric 1473627515. Vercel IDs taken from Notion; not independently revalidated in this phase. Content Lab remains unmapped; portfolio duplicate Vercel identity and Mandalas historical Supabase refs require separate verification. Do not infer live backend from map membership.

## Acceptance
- Existing signature, unknown repository, recovery and identity tests remain intact.
- Added pure tests: provider-scoped keys, invalid IDs, ordering and new mappings.
- Before wiring: runtime schema and payload size tests, invalid signature produces no effects, provider adapters normalize to contract, unknown/equal timestamps never overwrite blindly.
- Phase 02: 20 concurrent duplicate deliveries yield one durable record; acknowledgement after persistence; crash recovery, bounded retries, lease expiry, ambiguous Notion write reconciliation, stale-event protection per stream.
- Run npm run test:ops-bridge, npm run test:harness, npx tsc --noEmit, npm run build; independent review before any merge. No production readiness claim.
