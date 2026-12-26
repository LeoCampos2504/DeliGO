# GIT / DEPLOY HISTORY — DeliGO (P2-T05 workstream)

## ROLLBACK_FLOOR — T7-F19-C6 (registered 2026-12-22; in force in TESTING since 2026-12-25)

```text
ROLLBACK_FLOOR=b98002b0c92af14c0b35a0be13195169f97ccef9
REASON=first commit whose account deletion knows chat_mensajes.borradoConClienteId (C6 stage 6) and the first with order linking
RULE=once an environment runs this commit or a later one, never roll it back (Railway «Rollback» included) to an earlier commit
TECHNICAL_GUARANTEE=M84: an older version cannot delete an account with associated unmasked messages (DELIGO_C6_ASOCIACION_SIN_ENMASCARAR), nor reopen or reassign a linked order
STATUS=M84 applied in TESTING 2026-12-25T19:22:11Z (testing-codex c276e672): the floor is in force there · Production at 35c3b2d8 without M84: the floor starts to apply with its promotion
```

## T7-F19-C6 guest order linking (M84) — TESTING deploy, 2026-12-25 (Claude executor) · MC6 11/11 PASS, INDEPENDENT REVIEW PENDING

```text
AUTHORIZATION=operator after the independent review of 04de21da and c276e672: fast-forward of testing-codex only
PRE=Conteo PASS m84-f19-c6-conteo-20261225T191349Z (83 migrations, OFF/OFF) · Respaldo PASS m84-f19-c6-respaldo-20261225T191524Z (dump SHA-256 9c737a1930d6b76f35e74fc7b397968fe7513eb732310f23b037ee40afa30caf, rehearsal applied only M84, verifier PASS)
PROMOTION=testing-codex e8be76a9 → c276e672d4d372a7cfa94ceb37acfc4a679da3d1 2026-12-25T19:20:27Z (code 04de21da + docs) · main 35c3b2d8 unchanged
RAILWAY_TESTING=DeliGO Copy 77e76e1a SUCCESS (applied 20261220120000_t7_f19_c6_vinculacion_invitado 19:22:11Z) · chat en vivo 52833da5 and both crons SUCCESS · no variable changed
POSTDEPLOY=PASS m84-f19-c6-postdeploy-20261226T203009Z: 84 migrations, 121 fingerprints identical, 67 new objects, invariants 0, OFF/OFF
CI=testing-codex 51835574332 SUCCESS 202/202
CERTIFICATION=MC6-1, 2, 4..12 PASS 2026-12-26 (MC6-2/12 emulated mobile, MC6-10 physical phone) · guest purchases ON 20:44:57Z–21:01:35Z only · 6 QA orders cancelled · no 5xx · report: T7_F19_C6_CERTIFICACION_TESTING.md · evidence: deligo-testing-backups/mc6-certificacion-20261226
```

## T7-F19-C5 guest order recovery (M83) — TESTING deploy, 2026-12-16 (Claude executor) · CERTIFIED (MC5-1..MC5-7 + F-C5-03)

```text
F_C5_03=testing-codex 3bb1f7d8 → e8be76a9c2c310c0a22444f71f5f6f5769497809 2026-12-16T23:06:02Z (visitor recovery link, passive summary reader; no migration) · DeliGO Copy 5f70eb1b SUCCESS («83 migrations found», «No pending migrations to apply.», Ready 23:07:36Z) · chat en vivo fd65dd57 and Review Moderation Expiry d9d1eaea SUCCESS · Mesa Occupancy Cron SKIPPED · secret operational (malformed key 404) · OFF/OFF · no 5xx · CI testing-codex 49927884382 SUCCESS 193/193 · manual check approved (desktop and mobile) · main 35c3b2d8 unchanged
AUTHORIZATION=operator after the independent review of 3bb1f7d8: fast-forward of testing-codex only; secret set by the operator afterwards
PRE=Conteo PASS m83-f19-c5-conteo-20261216T201313Z (82 migrations, OFF/OFF) · Respaldo PASS m83-f19-c5-respaldo-20261216T201340Z (dump SHA-256 e22d354f41ceff78849b2174ba4e32071aaefbd6c6df63a0362fed761e77fe59, rehearsal applied only M83, verifier PASS)
PROMOTION=testing-codex 6e28257c → 3bb1f7d81ef05864ed4adce2c2b984a596b86d89 2026-12-16T20:17:59Z · main 35c3b2d8 unchanged
RAILWAY_TESTING=DeliGO Copy ec194e9b SUCCESS («83 migrations found», applied 20261216200000_t7_f19_c5_recuperacion_invitado, Ready 20:20:13Z) · chat en vivo, Review Moderation Expiry SUCCESS · Mesa Occupancy Cron SKIPPED
POSTDEPLOY=PASS m83-f19-c5-postdeploy-20261216T203722Z: checksum equal to Git, 118/118 fingerprints and historical catalog identical, 61 new objects identical to the rehearsal, verifier PASS · recovery 503 RECUPERACION_NO_DISPONIBLE without the secret
SECRET=INVITADO_RECUPERACION_HMAC_KEY set by the operator in DeliGO Copy TESTING only · redeploy e4fc500b SUCCESS 20:45:17Z on 3bb1f7d8 · malformed key → 404 CLAVE_NO_VERIFICABLE · value never read or logged
CI=testing-codex 49895128814 failed twice at Initialize containers (Docker Hub anonymous pull limit, 429 on postgres:16; no test ran) · same commit 192/192 on the functional branch (49885658300) · rerun of 49895128814 then SUCCESS 192/192 (confirmed by the independent review), workflow unchanged
CERTIFICATION=MC5-1..MC5-7 approved (operator + Railway check): MC5-3 internal_revoke revocar-acceso sockets=1 (21:40:53Z) · no 5xx · detail: T7_F19_C5_DISENO_TECNICO.md §12.7 · evidence without keys: deligo-testing-backups/F19-C5-EVIDENCIA-CERTIFICACION.txt
```

## T7-F19-C4 guest realtime chat — TESTING two-step deploy, 2026-12-15 (Claude executor) · CERTIFIED 2026-12-16 (MC4-1..MC4-7, MC4-5b)

```text
AUTHORIZATION=operator after the independent reviews of cd35a2c3 and de864664: two-step fast-forward (A = chat service, then B = monolith and browser)
STEP_A=testing-codex 23a09780 → 8058c2271df72ac1df1756dc55393b3e9130e3ce 2026-12-15T17:43Z · DeliGO Copy d4398493 SUCCESS (82 migrations, none pending) · chat en vivo 38a95215 SUCCESS · Review Moderation Expiry 285b1196 SUCCESS · Mesa Occupancy Cron SKIPPED · /api/invitado/realtime/token 404 (not yet present) · OFF/OFF · no 5xx
STEP_A_CI=testing-codex 49605981551 failed only in the chat-service step: security.test.js:113 TOKEN_EXPIRED (1 s token signed at the end of a second) → fixed in the test only (7678dc58, F-C4-02); its branch run 49607828542 stopped earlier at t7-f4-stock-inicial.integration.test.ts:181 (P2034, F-C4-01, pre-existing); branch run 49609537465 on de864664 (same code) success
STEP_B=testing-codex 8058c227 → de864664cc3a7603610b8f700b090007dc5ffdfb 2026-12-15T18:10:53Z · prisma/ delta = none · main 35c3b2d8 unchanged
STEP_B_CI=testing-codex 49611668527 success
RAILWAY_TESTING=DeliGO Copy 42a567f9 SUCCESS («82 migrations found», «No pending migrations to apply.», Ready 18:13:12Z) · chat en vivo cfd19ee7 SUCCESS (listening 18:11:37Z; the npm SIGTERM lines belong to the replaced container) · Review Moderation Expiry aec0c66e SUCCESS · Mesa Occupancy Cron SKIPPED
CHECKS=OFF/OFF · /api/invitado/realtime/token and /sala: 403 without same-origin, 404 uniform same-origin without a guest session · no 5xx after boot · chat-service publish compatibility to be confirmed on the first MC4-1 message (result=published)
RESOURCES_BASELINE=last hour before MC4 (60 samples): chat en vivo CPU avg 0.0002 vCPU, memory 27–41 MB · DeliGO Copy CPU avg 0.0027 vCPU, memory 131–353 MB
MANUAL=MC4-1..MC4-7 (deligo-testing-backups\F19-C4-MATRIZ-CERTIFICACION-TESTING.txt)
STEP_C=MC4-4 reconnect fix: testing-codex de864664 → 6e28257cd707386dd1b5d5f9471475b9ea04f33e 2026-12-15T18:40:03Z · prisma/ delta = none · DeliGO Copy d498398d SUCCESS (82 migrations, none pending, Ready 18:42:28Z) · chat en vivo a943c34b SUCCESS · Review Moderation Expiry 59927cd7 SUCCESS · Mesa Occupancy Cron SKIPPED
STEP_C_CI=testing-codex 49617688610 hung 6 h at client-account-deletion-chat (no test output) and was CANCELLED (F-C4-03) · single retry on the functional branch 8cbb4df8 (same application code + step time limit; not deployed): 49728812099 success 189/189
CERTIFICATION=MC4-1..MC4-7 + MC4-5b approved (operator, 2026-12-15/16) · internal_revoke revocar-sesion sockets=0 (17:45:43Z, socket already idle) and sockets=1 (18:02:41Z) · 22 comprador events published, 0 rejected · no 5xx in DeliGO Copy since 2026-12-15T18:42Z · detail: T7_F19_C4_DISENO_TECNICO.md §16
```

## T7-F19-C3-D shared chat core for account and PyR text — TESTING deploy, 2026-12-15 (Claude executor) · CERTIFIED (MD-1..MD-5)

```text
AUTHORIZATION=operator after the independent review of 23a09780 (CI 49462909821, 185/185): fast-forward to testing-codex, verify CI and Railway, prepare MD-1..MD-5
COMMITS=ce79a623 feat (shared core for account, Terminal and personal PyR text; PyR realtime; six canonical PyR states) · 23a09780 docs
GIT=testing-codex 15acee70 → 23a097801737588cd0a7e1de1231359b617f5e44 (fast-forward, no force) 2026-12-15T04:37Z · prisma/ delta = none · main 35c3b2d8 unchanged
CI=testing-codex run 49464465329 success
RAILWAY_TESTING=DeliGO Copy 0c006d3d-36ab-41b4-9b31-a6387f7c49da SUCCESS («82 migrations found», «No pending migrations to apply.», Ready 04:39:01Z) · chat en vivo 6a81f243 SUCCESS · Review Moderation Expiry 425614b8 SUCCESS · Mesa Occupancy Cron SKIPPED
MIGRATIONS=82 · SWITCHES=OFF/OFF (guests {"habilitados":false}, coverage {"modo":"OFF"}) · no errors or 5xx after boot
MANUAL=MD-1..MD-5 prepared (deligo-testing-backups\F19-C3-D-MATRIZ-CERTIFICACION-TESTING.txt; MD-3/MD-4 include one PyR attachment each)
DETAIL=codex-reports/T7_F19_C3_DISENO_TECNICO.md §17.6
PRODUCTION=untouched (main 35c3b2d8)
```

## T7-F19-C3-C fix F-C3-14 (chat realtime event keys) — TESTING deploy, 2026-12-15 (Claude executor) · MC3-11 TO RESUME

```text
AUTHORIZATION=operator after the independent review of 2bf76fac: add realtime-chat-evento-contrato.test.ts to CI, commit/push the functional branch and, once its CI is green, fast-forward testing-codex · no new migrations, no backup/rehearsal, no main/Production
COMMITS=984fa198 fix (A0 keys for chat.message.created, typing indicator) · 2bf76fac docs · 20fac01c CI step for the cross contract test · 15acee70 docs
CI_BRANCH=49451703364 (20fac01c) FAILED only in «Chat en vivo (esquema del evento y relay heredado)», unchanged since the green 49450638789; step log not accessible; locally 104/104 on 20fac01c → treated as unreproduced transient · 49452564037 (15acee70) success 183/183, including the new contract step
GIT=testing-codex c1a0f580 → 15acee70590458615081a16f4126b0a12d824ccd (fast-forward, no force) 2026-12-15T03:15Z · prisma/ delta = none · main 35c3b2d8 unchanged
CI=testing-codex run 49453461197 success
RAILWAY_TESTING=DeliGO Copy 9712ace7-d8a1-43a4-8fb2-8d3aa50dc2d9 SUCCESS («82 migrations found», «No pending migrations to apply.», Ready 03:17:10Z) · chat en vivo cd0b1231 SUCCESS (listening 03:16Z) · Review Moderation Expiry 83c8207b SUCCESS · Mesa Occupancy Cron a5f1bc33 SKIPPED
MIGRATIONS=82 · SWITCHES=OFF/OFF · no errors or 5xx after boot
DETAIL=codex-reports/T7_F19_C3_C_CERTIFICACION_TESTING.md §9
PRODUCTION=untouched (main 35c3b2d8)
```

## T7-F19-C3-C guest chat (M82) — TESTING deploy of DeliGO Copy, 2026-12-14 (Claude executor) · CERTIFICATION PENDING

```text
AUTHORIZATION=operator «Autorizo promover exclusivamente la candidata c1a0f580 a testing-codex mediante fast-forward y aplicar M82 en TESTING» after ChatGPT review of d36fe239 and the adjustments a0bbe674/c1a0f580 (branch CI 49400100777)
PRE=backup deligo-testing-pre-t7-f19-c3-c-m82-20261214T215235Z.dump (SHA-256 ba84fa46…e7d01e, unchanged before the push) · rehearsal m82-f19-c3-c-ensayo-20261214T220323Z PASS with local PostgreSQL 18.7 (18.6 tools could not restore a dump from the 18.7 server: pg_attver, F-C3-13) · no deploys between backup and promotion
GIT=testing-codex f8fee4e8 → c1a0f580d1808051da67a7a0ad7293811f6f6af4 (fast-forward, no force) 2026-12-14T22:06Z · prisma/ delta = M82 only · main 35c3b2d8 unchanged
CI=testing-codex run 49404664627 success
RAILWAY_TESTING=DeliGO Copy 49b84c04-e7da-4b0a-8c0f-029897843265 SUCCESS (commitHash c1a0f580; «82 migrations found» · «Applying migration `20261214200000_t7_f19_c3_c_chat_invitado`» · «All migrations have been successfully applied.» 22:08:25Z; Ready 22:08:43Z) · chat en vivo f1aa44b9 SUCCESS · Review Moderation Expiry 7d456035 SUCCESS · Mesa Occupancy Cron 5a7ff05f SUCCESS
MIGRATIONS=82 (M82 applied at boot); postdeploy verifier prepared, run by the operator
SWITCHES=OFF/OFF (anonymous reads: coverage {"modo":"OFF"}, guests {"habilitados":false})
SMOKE=no session, same origin: guest chat GET/POST and attachment download → 404 PEDIDO_NO_DISPONIBLE · without Fetch Metadata / other origin → 403 · no 5xx 22:08–22:13Z
MANUAL=MC3-11..14 prepared (deligo-testing-backups\F19-C3-C-MATRIZ-CERTIFICACION-TESTING.txt) + read-only query consultar-preparacion-f19-c3-c-testing.ps1
DETAIL=codex-reports/T7_F19_C3_C_CERTIFICACION_TESTING.md
PRODUCTION=untouched (main 35c3b2d8)
```

## T7-F19-C3-B guest order actions — TESTING deploy of DeliGO Copy, 2026-12-14 (Claude executor) · CERTIFICATION PENDING

```text
AUTHORIZATION=operator «T7-F19-C3-B — Promoción a TESTING» after ChatGPT INDEPENDENT_REVIEW_PASS (f8fee4e8, branch CI 49374632329 179/179)
GIT=testing-codex d387ff75 → f8fee4e859e6fc774614802c8d2c0535df4a5767 (fast-forward, no force) 2026-12-14T19:45Z · no prisma/ changes · main 35c3b2d8 unchanged
CI=testing-codex run 49376454830 success
RAILWAY_TESTING=DeliGO Copy 87b5b5e2-b347-424a-9f63-2ef5a5dd1fd7 SUCCESS (commitHash f8fee4e8; «81 migrations found» · «No pending migrations to apply.»; Ready 19:47:46Z) · chat en vivo caf8083f SUCCESS · Review Moderation Expiry e984cd91 SUCCESS · Mesa Occupancy Cron 8fce8a54 SKIPPED
MIGRATIONS=none new (81) · no backup or rehearsal needed (no schema change, per operator)
SWITCHES=OFF/OFF (anonymous reads: coverage {"modo":"OFF"}, guests {"habilitados":false})
SMOKE=anonymous POST /api/invitado/pedidos/<id>/cancelar → 404 · other origin /confirmar → 403
MANUAL=matrix B1–B6 prepared (deligo-testing-backups\F19-C3-B-MATRIZ-CERTIFICACION-TESTING.txt) + read-only query consultar-preparacion-f19-c3-b-testing.ps1; minimal data preparation awaits operator authorization
PRODUCTION=untouched (main 35c3b2d8)
```

## T7-F19-C3 F-C3-10 fix — TESTING deploy of DeliGO Copy, 2026-12-14 (Claude executor) · CERTIFIED

```text
AUTHORIZATION=operator «T7-F19-C3-A1 — Promoción de la corrección a TESTING» after ChatGPT review (d387ff75, branch CI 49362874334 176/176)
GIT=testing-codex acec15e6 → d387ff75b56a899500ed3ff826f250366845dea7 (fast-forward, no force) 2026-12-14T18:47Z · no prisma/ changes · main 35c3b2d8 unchanged
CI=testing-codex run 49364455769 success (176/176 per ChatGPT)
RAILWAY_TESTING=DeliGO Copy 9a3b34f7-1462-448e-99f2-53127b3955d5 SUCCESS (commitHash d387ff75; «81 migrations found» · «No pending migrations to apply.»; Ready 18:48:53Z) · chat en vivo bc7f40b9 SUCCESS · Review Moderation Expiry 18bb3c19 SUCCESS · Mesa Occupancy Cron 8ff92222 SKIPPED
MIGRATIONS=none new (81)
SWITCHES=OFF/OFF (anonymous reads: coverage {"modo":"OFF"}, guests {"habilitados":false})
POSTDEPLOY_M80_M81=first run FAIL at the Git step (expected acec15e6 refs) → script adapted to the authorized promotion (d387ff75 must descend from acec15e6 without prisma/ changes) → ACTIVIDAD_A_CONCILIAR, reconciled: 81 migrations and checksums, historical catalog and new objects identical; 110/113 tables identical; sesiones +1, push_subscriptions +1, clientes 1 row = operator QA login 18:26Z
CERTIFICATION=operator 7/7 · DC-4 confirmed in the log (bun, padreProtegido, Landlock ABI 7, seccomp, no_new_privs, environ blocked) · 6 uploads 201, fake 422, downloads 200, 0 5xx · memory peak ~346 MB / 8 GB · anonymous access 401 · see codex-reports/T7_F19_C3_A1_CERTIFICACION_TESTING.md
PRODUCTION=DeliGO f918a582 SUCCESS on 35c3b2d8, untouched
```

## T7-F19-C3 A0+A1 (M80/M81) — TESTING deploy of DeliGO Copy, 2026-12-14 (Claude executor)

```text
AUTHORIZATION=operator «T7-F19-C3-A1 — Autorización de TESTING» after ChatGPT INDEPENDENT_REVIEW_PASS (acec15e6, branch CI 49315084669 174/174)
BACKUP=operator-run respaldar-y-verificar-m80-m81-f19-c3-testing.ps1 -Fase Respaldo PASS · dump deligo-testing-pre-t7-f19-c3-m80-m81-20261214T181328Z.dump 1,708,334 bytes SHA-256 7f9e0824f87a9abb02e8d3073b7169d86aa83b7edfadd45bfbfc94a3e62ba754 (re-hashed by Claude) · local rehearsal M80→M81: historical data and catalog IDENTICAL, 202 new objects
GIT=testing-codex 100a1e63 → acec15e64c5a070b31ceed6e59102d2517d6a7d3 (fast-forward, no force) 2026-12-14T18:18Z · main 35c3b2d8 unchanged
CI=testing-codex run 49358459397 success
RAILWAY_TESTING=DeliGO Copy 51932615-4df8-49be-b7da-6b194c0218cd SUCCESS (commitHash acec15e6; «81 migrations found» · applied 20261213000000_t7_f19_c3_a0_adjuntos_privados and 20261213120000_t7_f19_c3_a1_endurecimiento_borrado · «All migrations have been successfully applied.»; `bun .next/standalone/server.js` Ready 18:20:06Z) · chat en vivo ed421e14 SUCCESS · Review Moderation Expiry f9d8fc6e SUCCESS · Mesa Occupancy Cron 05ee3426 SUCCESS
MIGRATIONS=M80 + M81 (81 total)
SWITCHES=OFF/OFF (unchanged)
SMOKES=anonymous GET / 307 · /cliente 200 · /login 200 · no errors after boot · memory at rest ~174 MB of 8 GB
POSTDEPLOY=run after the d387ff75 promotion (entry above): reconciled
RESULT=deploy verified; first manual upload 18:27:03Z → 500 (F-C3-10: server loaded sharp). Superseded by d387ff75 (entry above)
PRODUCTION=DeliGO f918a582 SUCCESS on 35c3b2d8, untouched
```

## F-ICO-1 withdrawals error precedence — TESTING deploy of DeliGO Copy, 2026-12-11 (Claude executor)

```text
AUTHORIZATION=operator «Promoción F-ICO-1 y cierre de iconografía» after ChatGPT review APPROVED (SHA 100a1e63, branch CI 48714005924/149743943526 153/153)
GIT=testing-codex 4ec0f100 → 100a1e6375f2d7fa7c749f80b89fbfba54429874 (fast-forward, no force; includes docs commit e280400f) 2026-12-11T05:11:16Z · main 35c3b2d8 unchanged
CI=testing-codex run 48718768895, job validate 149759720530 success 153/153 (05:11:21Z–05:16:55Z) · closes the red run 48704794600 on 4ec0f100
RAILWAY_TESTING=DeliGO Copy 81afdf3e-13e5-47f5-9cea-1720641f4058 SUCCESS (commitHash 100a1e63; «79 migrations found» · «No pending migrations to apply.»; Ready 05:12:51Z) · chat en vivo 61c04834 SUCCESS · Review Moderation Expiry 95a4af9f SUCCESS · Mesa Occupancy Cron 1a8b2e5f SKIPPED
MIGRATIONS=none
SWITCHES=guest purchases OFF, commercial coverage OFF (read anonymously before and after)
SMOKES=05:18Z anonymous GET only: / 307 → /cliente · /cliente, /cliente/mis-pedidos, /login, /n/burgerking 200 · catalog, promoted and guest summary 200 · account orders, unread and personal withdrawals (list, summary) 401 · no financial operations or orders
LOGS_HTTP=no application errors after boot · last hour 120 requests, 0 5xx
PRODUCTION=DeliGO f918a582 SUCCESS on 35c3b2d8, untouched
```

## Client iconography (Lucide) — TESTING deploy of DeliGO Copy, 2026-12-11 (Claude executor)

```text
AUTHORIZATION=operator «Promoción de iconografía unificada a TESTING» after ChatGPT review APPROVED (SHA 4ec0f100, branch CI 48632039067/149458254345 152/152)
GIT=testing-codex 8d399e96 → 4ec0f100008f00e8db3fb9a0ea77733e5837a232 (fast-forward, no force, no new commits) 2026-12-11T03:18:28Z · main 35c3b2d8 unchanged
CI=testing-codex run 48704794600, job validate 149713125996 FAILURE at step 52 (t7-f1-retiros-personales.integration.test.ts; steps 53-152 not run) · same SHA 152/152 on the branch · rerun pending (F-ICO-1)
RAILWAY_TESTING=DeliGO Copy 96d29bb0-a305-4d05-bec3-71fdf168d6c1 SUCCESS (commitHash 4ec0f100; «79 migrations found» · «No pending migrations to apply.»; Ready 03:20:29Z) · chat en vivo 897086b2 SUCCESS · Review Moderation Expiry 00b0b7d4 SUCCESS · Mesa Occupancy Cron e185ee00 SKIPPED
MIGRATIONS=none
SWITCHES=guest purchases OFF, commercial coverage OFF (read anonymously before and after)
SMOKES=03:22–03:25Z anonymous GET only: / 307 → /cliente · /cliente, /cliente/mis-pedidos, /login, /n/burgerking 200 · account orders, unread 401 · guest summary 200 · filters Todos 117 / Restaurantes 114 / Ropa 0 / Negocios 3 = /api/negocios
LOGS_HTTP=no application errors after boot · last hour 108 requests, 0 5xx
PRODUCTION=DeliGO f918a582 SUCCESS on 35c3b2d8, untouched
```

## T7-F19-C2 unified access — TESTING deploy of DeliGO Copy, 2026-12-10 (Claude executor)

```text
AUTHORIZATION=operator «T7-F19-C2 — Promoción definitiva del acceso unificado» after ChatGPT F19_C2_UNIFIED_ACCESS_FINAL_REVIEW_PASS — READY_FOR_TESTING
GIT=testing-codex 87402638 → 8d399e9608b3dd8bdaa612e9b1bbcace5e58be93 (fast-forward, no force, no new commits) 2026-12-10T18:06:30Z · main 35c3b2d8 unchanged
CI=testing-codex run 48612258217, job validate 149387479752 success 152/152 (branch run 48579095947 / job 149267561150 also 152/152)
RAILWAY_TESTING=DeliGO Copy 90ccc4b7-2dee-4c39-8d77-87d4ce220101 SUCCESS (commitHash 8d399e96; «79 migrations found» · «No pending migrations to apply.»; Ready 18:08:31Z) · chat en vivo 4da00e02 SUCCESS · Review Moderation Expiry 899c8c0b SUCCESS · Mesa Occupancy Cron 1eeb856b SKIPPED (watch patterns; 03a1d4c3 stays active)
MIGRATIONS=none new (no prisma/ changes vs 87402638); M79 backup/verification not repeated (already PASS)
SWITCHES=guest purchases OFF, commercial coverage OFF (read anonymously before and after)
SMOKES=18:10Z anonymous GET only: / 307 · /cliente, /cliente/mis-pedidos, /n/<slug>, /cliente/n/<slug> 200 · /cliente?tab=pedidos 307 → /cliente/mis-pedidos · account orders, unread and /me 401 · guest list/summary 200 empty · fake detail/tracking 404 PEDIDO_NO_DISPONIBLE · GET revisado 405 · private, no-store, no Set-Cookie · served bundle contains the 8d399e96 code
LOGS_HTTP=no application errors after boot · last hour 0 5xx
PRODUCTION=DeliGO f918a582 SUCCESS on 35c3b2d8, untouched
```

## T7-F19-C2 — TESTING deploy of DeliGO Copy with M79, 2026-12-10 (Claude executor)

```text
AUTHORIZATION=operator «T7-F19-C2 — Respaldo y promoción controlada a TESTING» after ChatGPT F19_C2_FINAL_INDEPENDENT_REVIEW_PASS — READY_FOR_TESTING
BACKUP=pre-M79 dump 2026-12-10T02:43:14Z–02:44:34Z (deligo-testing-backups, 1706280 bytes, sha256 re-verified without reading contents) · 78 migrations, 0 failed/pending · switches OFF/OFF · M79 absent · inventory and table fingerprints PASS
GIT=testing-codex 6496a2eb → 87402638a6ee60ff066b5f058338b285796ca545 (fast-forward, no force, no new commits) 2026-12-10T02:45:43Z · main 35c3b2d8 unchanged
CI=testing-codex run 48459087347 (F10-B2.2-E TESTING validation) success 02:45:53Z–02:49:59Z
RAILWAY_TESTING=DeliGO Copy f8395fe7-2b6b-4e14-be59-c92f48a01b26 SUCCESS (commitHash 87402638; M79 20261210000000_t7_f19_c2_estado_revisado applied 02:47:20Z; Ready 02:47:34Z) · chat en vivo c762d8db SUCCESS · Review Moderation Expiry e75893c9 SUCCESS · Mesa Occupancy Cron 03a1d4c3 SUCCESS
SMOKES=anonymous: resumen and listado 200 empty with ambito null · detalle, tracking and odd id 404 PEDIDO_NO_DISPONIBLE · revisado GET 405
POSTDEPLOY=operator ran respaldar-y-verificar-m79-f19-c2-testing.ps1 -Fase Postdeploy: PASS
ROLLBACK_NOTE=previous DeliGO Copy 4146d702 (6496a2eb) would re-enable guest geographic tracking (pre D-C2-6); keep OFF/OFF
PRODUCTION=DeliGO f918a582 SUCCESS on 35c3b2d8, untouched (metadata only)
```

## T7-F19-C1 — TESTING deploy of DeliGO Copy, 2026-12-09 (Claude executor)

```text
AUTHORIZATION=operator «T7-F19-C1 — Promoción controlada a TESTING» after ChatGPT F19_C1_INDEPENDENT_REVIEW_PASS
GIT=testing-codex cd3dc50a → 6496a2eb55df2a7e94c87a9f781f674f9375c2c7 (fast-forward, no force/squash/merge, no new commits) · main 35c3b2d8 unchanged
CI=testing-codex run 48401767918, job validate 148653126218 success 147/147 (branch run 48400017259 / job 148646823733 also 147/147)
RAILWAY_TESTING=env f37d0c49 · DeliGO Copy 4146d702-8ef2-4a57-ab8d-5ad4d2f0565b SUCCESS (commitHash 6496a2eb; «78 migrations found» · «No pending migrations to apply.»; Ready in 121 ms 20:49:46Z) · chat en vivo 10cd8396 SUCCESS · Review Moderation Expiry 4be2309e SUCCESS · Mesa Occupancy Cron 4126ddea SKIPPED (watch patterns; previous 89785f10 stays active, last run succeeded 20:47Z)
MIGRATIONS=none new (no prisma/ changes vs cd3dc50a)
SWITCHES=compras invitadas OFF ({"habilitados":false}) · cobertura comercial OFF ({"modo":"OFF"}) · read anonymously before and after
SMOKES=20:53Z anonymous: /api/invitado/pedidos 200 empty lists · /[id] 404 PEDIDO_NO_DISPONIBLE · /[id]/tracking same 404 · bad cursor 400 · all private, no-store, no Set-Cookie · catalog /api/negocios, /api/negocios/<slug>, /n/<slug> 200, / 307
LOGS_HTTP=no application errors after boot · last hour 0 5xx (4xx only from smokes and pre-existing traffic) · Postgres TESTING shows 2 warnings already present before the deploy
PRODUCTION=DeliGO f918a582 SUCCESS on 35c3b2d8, untouched
```


## T7-F18/T7-F19 — TESTING deploys of DeliGO Copy, 2026-12-03 → 2026-12-05 (Codex executor; recorded by Claude 2026-12-09 from Railway metadata, read-only)

```text
ENV=Railway TESTING f37d0c49-b737-49e8-be89-a00c13734fae · service DeliGO Copy c6335604-063a-4a10-9c82-b0acb9e8ca7a · branch testing-codex (fast-forward, no force)
D1=ad112ae7-64ca-4036-ba92-3a1e5ed9a358 · f3b8b5f0 (F18 B/C/D + review fixes, migration 74) · 2026-12-03T18:46Z · CI 47177624309 / 144507723819 138/138 · REMOVED 2026-12-03T23:48Z
D2=1d14832d-4180-480b-8756-07f4b4ac1030 · 35c3b2d8 (F18 P5, migration 75) · 2026-12-03T23:46Z · CI testing-codex 47230408045 / 144695666928 138/138 · REMOVED 2026-12-04T22:16Z · certified 46/46, then published to Production (see next section below)
D3=a1f9893f-07ca-409f-9e1c-dd584c6419a8 · d058f253 (F19-A, migrations 76-77) · 2026-12-04T22:13Z · CI 47436154411 / 145401706599 139/139 · REMOVED 2026-12-05T06:47Z · F19_A_CERTIFIED_IN_TESTING_OFF
D4=4cf3b641-a943-42ff-8edc-d8092c7e4c0c · a2fbe7cc (F19-B initial) · 2026-12-05T06:45Z · CI 47490579341 / 145582141365 142/142 · REMOVED 2026-12-05T19:35:57Z · first QA window 07:24:56–07:37:42Z (B-01 PASS, B-02 blocked by INC-01/INC-02 = F-T7-28/29)
D5=09a46aff-d598-4c5d-a107-e2118a98fab5 · cd3dc50a (F19-B fixes 8e8e811b/50a95737 + B-04a migration 78) · 2026-12-05T19:33:43Z SUCCESS 19:35:53Z · CI 47560299741 / 145799778466 143/143 · ACTIVE · postdeploy SQL PASS 78/0/0, 112/112 · F19_B_CERTIFIED_IN_TESTING_OFF — MIXED_EVIDENCE (T7_F19_B_CERTIFICACION_TESTING.md)
NOT_DEPLOYED=50a95737 (CI 47497684452 143/143) excluded by B-04a · 8e8e811b and be33579c branch-only (be33579c CI 47538003867 failure, fixed by cd3dc50a CI 47538439304 success) · fe17787f branch CI 47482995052 failure, fixed by a2fbe7cc
COMPANION_SERVICES_D5=chat en vivo 658116ff · Mesa Occupancy Cron 89785f10 · Review Moderation Expiry c9476546 — SUCCESS, same commit
MAIN_PRODUCTION=unchanged at 35c3b2d86c09dc4df75d131691b33f8f255b2d82 (tag prod-2026-12-04-35c3b2d8); testing-codex 9 commits ahead, 0 behind
TESTING_SWITCHES=guest purchases OFF, commercial coverage OFF (both after the audited QA window close 2026-12-05T20:57:11.080Z)
```

## T7-F18 (B/C/D + P5) — PRODUCTION publication and verification in OFF (2026-12-04)

```text
CONTEXT=Codex published main by fast-forward 4361ac67 → 35c3b2d86c09dc4df75d131691b33f8f255b2d82 and was interrupted during postdeploy verification; operator «T7-F18 — Recuperación de ejecución interrumpida y cierre de Production» (read-only recovery; no republish/redeploy/SQL writes/orders/mode changes)
PRECHECKS_BY_OPERATOR=46/46 TESTING cases · testing-codex CI 138/138 · historical reconciliation resolved · Production backup sha256 898a42f72bc731f96d458fcdb8e8a366d3de2a02ba0b97b362fdbdeaa9e37e2e (identity 7647697794453377068|16384|railway) + rehearsal of migrations 74/75 PASS
REFS=origin/main = origin/testing-codex = 35c3b2d86c09dc4df75d131691b33f8f255b2d82 · tag prod-2026-12-04-35c3b2d8 sobre el SHA funcional
CI_MAIN=47382283221 / job 145213297686 validate SUCCESS 138/138 (17:00:41–17:05:42Z)
RAILWAY_PRODUCTION=DeliGO f918a582-ad7c-41b4-9e69-c2a1ced08ec8 SUCCESS 17:03:07Z · chat en vivo 1b8ddddc SUCCESS · Mesa Occupancy Cron 57049946 SUCCESS (deployed, not skipped) · Review Moderation Expiry cce1aa65 SUCCESS — all commit 35c3b2d8 branch main · Postgres cba61805 online (unchanged) · previous DeliGO d7d78bfc (4361ac67) REMOVED, rollback-capable
MIGRATIONS=«75 migrations found» · applied 20261203120000_t7_f18_bcd_cobertura_comercial + 20261203130000_t7_f18_p5_alta_en_enforce · «All migrations have been successfully applied.» · Ready in 71 ms
LOGS_HTTP=no application errors after boot · 4 Postgres «SSL error: unexpected eof» at 17:03:10Z coincident with retirement of the prior deployment · 6 h: 82 requests, 0 5xx · crons errors 0
SMOKE=public mode GET /api/negocios/cobertura {"modo":"OFF"} no-store · batch validation 400 · owner/SuperAdmin coverage routes without session 401 · profile exposes only coverage booleans · listing without polygons · localities dataset sha256 identical to repo · / 307 · /n/burger-tigre 200 · mesa-geofence 200 missing
DB_VERIFICATION=PASS · verificacion-postdeploy-f18-production-20261204T172042Z.json · PostgreSQL 7647697794453377068|16384|railway, TLS, read-only · 75 applied, 0 failed, 0 pending · exact 74/75 checksums, historical 73 intact · OFF with null adaptation start, 0 mode transitions and evaluations · 13 historical businesses with P5 false · historical locations and fingerprints of 11 checked tables intact; no activity to reconcile
CLOSEOUT=F18_COMPLETED_AND_CERTIFIED_IN_PRODUCTION_OFF — READY_FOR_F19_DESIGN · GPS-01 before ENFORCE · deferred TESTING business cleanup · next: T7-F19 design
```

## T7-F18-B/C/D — correcciones pre-TESTING sobre 269dd257 (2026-12-03, Codex)

- Publicación autorizada únicamente por fast-forward en `codex/t7-f18-bcd-cobertura-comercial`. El SHA exacto y el
  run/job final se registran en el informe de la candidata. `main` y `testing-codex` siguen en `4361ac67`.
- Sin integración ni despliegue de B/C/D, ni aplicación de la migración 74 en Railway. Respaldo, restauración
  aislada y verificación de la migración requieren la autorización de TESTING.

## T7-F5 — PRODUCTION publication 51a14e80 · tag prod-2026-12-02-51a14e80 (2026-12-02, Claude Code)

```text
AUTHORIZATION=operator «T7-F5 — Autorización de publicación en Production»: fast-forward of main a3000e928a07f3c3b958981ea92511117d5aac28 → 51a14e8029ccc82d8c20f800703f78c15ee61262 exactly, without the later local doc commits; no force/reset/rebase
PRECHECKS=origin/main a3000e92 · origin/testing-codex 51a14e80 · ancestry OK (16 ahead, 0 behind) · no prisma/ changes · T7-F5 scope only · CI 46959471415 / 46982455630 124/124 · Production slugs aggregate (operator): 13, max 20, 0 incompatible · TESTING R5/R6 verifier (operator): 0 FALLAS / 0 REVISAR
PUSH=a3000e92..51a14e80 main (22:55:23 UTC, ff, no force) · main = testing-codex = 51a14e80 · local docs 50cdcdd1, 1a0cff47, fdb3233b and this closeout NOT pushed
CI_MAIN=46989751448 / job 143853179639 validate SUCCESS — 124/124 steps
RAILWAY_PRODUCTION=DeliGO fb49f457-882c-45dd-bbf8-2baa055b0b2f SUCCESS (Compiled successfully 19.1s; «73 migrations found in prisma/migrations» · «No pending migrations to apply.»; Ready 68 ms 22:58:01Z; SUCCESS 22:58:04Z) · chat en vivo 9a7ca702 SUCCESS · Review Moderation Expiry ce869586 SUCCESS · DeliGO Mesa Occupancy Cron 7577456f SKIPPED (watch patterns; active deploy 1b0bc362 of 2026-12-01 stays — the diff touches neither scripts/expire-mesa-occupancies.ts nor its imports src/lib/db.ts / src/lib/mesa-occupancy-expiration.ts, prisma/ or package files; last cron run succeeded 22:46:53Z) — all on commit 51a14e80, branch main · Postgres cba61805 online (1 pre-existing warning) · pendingWork empty
SMOKE=deligo.ar / 307, /cliente 200, /login 200, /n/burger-tigre 200 · GET /api/public/mesa-cuenta (public listed business, mesa 1): no cookie 200 sin_sesion · fake occupancy cookie 200 sin_sesion · Burger-Tigre (exact, no normalization) 200 sin_sesion · 160 chars 200 sin_sesion · 161 chars / space / ../ / mesa 0 → 400 · every response Cache-Control private, no-store, no account data, no cookie set · POST /api/public/mesa-geofence (own Origin) without location 200 status missing, canContinue false, occupancyReady false, no occupancy cookie · invalid slug and 161 chars → 400 · HTTP last hour 2xx 14 / 3xx 8 / 4xx 10 (smokes) / 5xx 0 · no runtime error lines after boot (npm/Prisma update notices on stderr are pre-existing)
LIMITS=no orders, occupancies, accounts or movements created in Production; no new Production DB query
TAG=prod-2026-12-02-51a14e80 (annotated) → 51a14e8029ccc82d8c20f800703f78c15ee61262 (tag push only; no branch moved, no deploy) · note: the a3000e92 publication has no prod-* tag
```

## T7-F18-A — PRODUCTION publication 4361ac67 · tag prod-2026-12-03-4361ac67 (2026-12-03, Claude Code)

```text
AUTHORIZATION=operator «AUTORIZACIÓN DE PRODUCTION — T7-F18-A»: fast-forward of main 51a14e8029ccc82d8c20f800703f78c15ee61262 → 4361ac679181a5c74cb3af46067a23bdc67f8f64 exactly, without the later local doc commits (700b8fa3, 8d430dfb); no force; extraordinary backup waived (no schema/migration/dependency changes; routine backups kept); plan P0–P9
EVIDENCE=verificacion-t7-f18-a-complementaria-20261203T054157Z.json PASS (script de SOLO LECTURA ejecutado por el operador; segunda ejecución — la primera resultó FAIL exclusivamente por configuraciones temporales de V4/V6 todavía sin restaurar; tras restaurarlas, PASS): único pedido de la ventana #rt842d · paola-vinal · domicilio · productos $2000 · delivery $100 · servicio $100 · total $2200 · 0 duplicados · 0 inconsistencias financieras · 0 pedidos adicionales · 0 inconsistencias de negocio, ítems, dirección o coordenadas · paola-vinal experto, 2 zonas activas, primera zona $100, retiro habilitado · burgerking simple $200, retiro habilitado
CERTIFICATION=31686b6e 25/25 + 4361ac67 V1–V6 6/6 = 31/31 mandatory, A3 optional skipped (CI) · CI 47039631652 + 47041576621 SUCCESS 135/135
PRECHECKS=origin/main 51a14e80 · origin/testing-codex = origin/codex/t7-f18-a-base-geografica = 4361ac67 · ancestry OK (16 ahead, 0 behind) · no prisma/ or package changes · no tag prod-2026-12-03* · Production DeliGO fb49f457 SUCCESS on 51a14e80
PUSH=51a14e80..4361ac67 main (05:43:44 UTC, ff, no force) · main = testing-codex = 4361ac67 · local docs 700b8fa3, 8d430dfb and this closeout NOT pushed
CI_MAIN=47044698924 / job 144041463007 validate SUCCESS — 135/135 (05:43:53–05:49:04Z)
RAILWAY_PRODUCTION=DeliGO d7d78bfc-e643-4b10-aa9a-170c4a1ff92d SUCCESS (05:45:49Z; «73 migrations found in prisma/migrations» · «No pending migrations to apply.»; Ready in 111 ms) · chat en vivo fc3ce2e6 SUCCESS · Review Moderation Expiry 05b5680a SUCCESS · DeliGO Mesa Occupancy Cron 9b5a26cc SKIPPED (watch patterns; same as TESTING) — all on commit 4361ac67, branch main · previous DeliGO fb49f457 kept as rollback target (not needed)
SMOKE=deligo.ar sin sesión, sin pedidos ni cambios: cotización pública GET /api/negocio/delivery-zonas burger-tigre ANTES de publicar 401 (F-T7-25) → DESPUÉS 200 con sólo delivery/mode/reason y Cache-Control private, no-store (en el local y a ~100 km: outside_zones en modo experto — mismo algoritmo y mismas reglas que el servidor en 51a14e80, refleja las zonas guardadas del negocio; no es regresión; sin consulta a datos de Production) · lat abc / lat 95 / lng Infinity / slug con espacio / slug ../config → 400 · negocio inexistente 404 · /api/negocio/config, POST y HEAD a la ruta exceptuada y /delivery-zonas/extra → 401 · / 307 · /api/negocios 200 · /n/burger-tigre 200 · POST /api/public/mesa-geofence burger-tigre mesa 1 sin ubicación 200 missing, occupancyReady false
HTTP=DeliGO Production last hour: 39 requests, 0 5xx (4xx = the smokes and the pre-publication baseline) · no error/exception lines after boot (npm/Prisma update notices on stderr are pre-existing)
LIMITS=no orders, configurations, sessions or Production DB queries; manual certification not repeated in Production
TAG=prod-2026-12-03-4361ac67 (annotated) → 4361ac679181a5c74cb3af46067a23bdc67f8f64 (tag push only; no branch moved, no deploy)
```

## T7-F18-A corrección visual «Gratis» (5b0df6a7) — TESTING deploy (2026-12-03, Claude Code)

```text
AUTHORIZATION=operator «T7-F18-A — Evidencia confirmada e integración controlada en TESTING» (4361ac67 only, ff, no force, no merge commit; conditional on F-T7-26 not blocking → evaluated non-blocking) after ChatGPT independent review
CANDIDATE=4361ac679181a5c74cb3af46067a23bdc67f8f64 (visual fix 5b0df6a7) · CI codex/t7-f18-a-base-geografica 47039631652 / job 144024399126 SUCCESS 135/135 · 3 commits over 31686b6e, 0 divergent, 11 files, no prisma/ changes
PUSH=31686b6e..4361ac67 testing-codex (05:18:06 UTC, ff verified, no force) · main unchanged 51a14e80 (Production)
CI_TESTING_CODEX=47041576621 / job 144030954003 validate SUCCESS 135/135 (05:18:14–05:23:06 UTC) · runs for the SHA: exactly 2 (branch + testing-codex)
RAILWAY_TESTING=DeliGO Copy d6164fed SUCCESS (Compiled 18.4s; Ready 79 ms 05:19:33Z) · Review Moderation Expiry 2dbb91b3 SUCCESS · chat en vivo cb5e625c SUCCESS · Mesa Occupancy Cron 7c0291ff SKIPPED (watch patterns: no changed file matches) — all on commit 4361ac67
MIGRATIONS=«73 migrations found in prisma/migrations» · «No pending migrations to apply.» · no backup (no schema/data change) · no runtime errors after boot
SMOKE=quote without session: paola-vinal at the business 200 $100 «Zona 1», ~100 km 200 outside_zones · burgerking 200 $200 · quote-only keys + Cache-Control private, no-store · invalid coordinates/slug 400 · unknown business 404 · /api/negocio/config, POST/HEAD on the exempted route and /delivery-zonas/extra 401 · GET / 307 · /api/negocios 200 · /n/burgerking 200 · mesa-geofence paola-vinal mesaNumero 1 without location 200 missing
HTTP=DeliGO Copy last hour: 0 5xx
PRODUCTION=untouched: main 51a14e80, DeliGO fb49f457 still latest
LIMITS=no orders, configurations or sessions created; complementary manual certification V1–V6 pending (not executed)
```

## T7-F18-A + corrección F-T7-25 — TESTING deploy (2026-12-03, Claude Code)

```text
AUTHORIZATION=operator «T7-F18-A — Integración de la candidata F-T7-25 en TESTING» (31686b6e only, ff, no force, no merge commit) after ChatGPT independent review (APROBADA TÉCNICAMENTE PARA TESTING)
CANDIDATE=31686b6e522dd57cba41a3c20a4313898def7243 (implementation d8c0f085) · CI codex/t7-f18-a-base-geografica 47031629646 / job 143997624867 SUCCESS 134/134 · 3 commits over 5e70d6ac, 17 files, no prisma/ changes
PUSH=5e70d6ac..31686b6e testing-codex (04:08:00 UTC, ff verified, no force) · main unchanged 51a14e80 (Production)
CI_TESTING_CODEX=47032940192 / job 144001985670 validate SUCCESS 134/134 (04:08:08–04:12:09 UTC) · runs for the SHA: exactly 2 (branch + testing-codex)
RAILWAY_TESTING=DeliGO Copy 3dcb7f3c SUCCESS (Compiled 19.7s; Ready 76 ms 04:09:41Z) · Review Moderation Expiry ed78a755 SUCCESS · chat en vivo dd98239f SUCCESS · Mesa Occupancy Cron 261ff7ea SKIPPED (watch patterns: no changed file matches) — all on commit 31686b6e
MIGRATIONS=«73 migrations found in prisma/migrations» · «No pending migrations to apply.» · no backup (no schema/data change) · runtime logs after boot: no errors
SMOKE_F_T7_25=GET /api/negocio/delivery-zonas without session: paola-vinal (expert) at the business location → 200 {delivery:true, precioDelivery:100, mode:expert, zonaNombre:"Zona 1"}; ~100 km away → 200 {delivery:false, reason:outside_zones, mode:expert} · burgerking (simple) → 200 {delivery:true, precioDelivery:200, mode:simple, zonaNombre:null} · only quote keys, Cache-Control «private, no-store» on every answer · lat abc / lat 95 / lng Infinity → 400 · slug «a b» / «../config» → 400 · unknown business → 404 · GET /api/negocio/config without session → 401 · POST and HEAD on the exempted route → 401 · GET /api/negocio/delivery-zonas/extra → 401
SMOKE_BASIC=GET / 307 (usual redirect) · GET /api/negocios 200 · GET /n/burgerking 200 · POST /api/public/mesa-geofence {slug:paola-vinal, mesaNumero:1} without location → 200 status missing, occupancyReady false (a first call with the wrong field name «mesa» got the route's expected 400)
HTTP=DeliGO Copy last hour: 42 requests, 0 5xx, 19 4xx (all from the smokes of both deploys)
PRODUCTION=untouched: main 51a14e80, DeliGO fb49f457 still latest
LIMITS=no orders, configurations or sessions created; consolidated manual certification pending (not executed)
```

## T7-F18-A base geográfica compartida (F-T7-19/20/21/24) — TESTING deploy (2026-12-03, Claude Code)

```text
AUTHORIZATION=operator «T7-F18-A — Autorización de integración y despliegue en TESTING» (5e70d6ac only, ff, no force, no merge commit)
CANDIDATE=5e70d6ac31aa44b51146db0eee32563c68cc0366 · CI codex/t7-f18-a-base-geografica 47026901570 / job 143981926305 SUCCESS 133/133 (previous candidate 1d1845b7: 47025273791 / 143976504223 SUCCESS 133/133) · reviewed independently by ChatGPT
PUSH=51a14e80..5e70d6ac testing-codex (03:30:11 UTC, ff verified, no force; no prisma/ changes) · main unchanged 51a14e80 (Production)
CI_TESTING_CODEX=47028139558 / job 143986084502 validate SUCCESS 133/133 (03:30:15–03:35:10 UTC) · runs for the SHA: exactly 2 (branch + testing-codex), none duplicated
RAILWAY_TESTING=DeliGO Copy 434c0354 SUCCESS (Compiled 18.4s; Ready 78 ms 03:31:49Z) · Review Moderation Expiry 2db7dbb4 SUCCESS · chat en vivo e95eb6e3 SUCCESS · Mesa Occupancy Cron 35a66853 SKIPPED (watch patterns: no changed file matches) — all on commit 5e70d6ac
MIGRATIONS=«73 migrations found in prisma/migrations» · «No pending migrations to apply.» · no backup (no schema/data change)
SMOKE=GET / 307 (redirect, as usual) · GET /api/negocios 200 · GET /n/burgerking 200 · GET /api/negocios/burgerking 200 · POST /api/public/mesa-geofence paola-vinal mesa 1 without location → 200 status missing, occupancyReady false · invalid slug → 400 · GET /api/negocio/delivery-zonas (any params, no session) → 401 «Se requiere autenticación de negocio» from src/proxy.ts (PRE-EXISTING since 0e96d4db, see F-T7-25) · 0 HTTP 5xx (21 requests / 1 h), no runtime errors after boot
PRODUCTION=untouched: main 51a14e80, DeliGO fb49f457 still latest
LIMITS=no orders, configurations or sessions created; preview route behaviour behind the proxy covered only by CI route tests; focused manual certification pending
```

## T7-F5 correcciones F-T7-15 / F-T7-16 / F-T7-17 — TESTING deploy (2026-12-02, Claude Code)

```text
AUTHORIZATION=operator «T7-F5 — Integración de correcciones en TESTING» (51a14e80 only, ff, no force, no git reset)
CANDIDATE=51a14e8029ccc82d8c20f800703f78c15ee61262 · CI 46959471415 / job 143743058977: 1673 passed, 0 failed, 124/124 steps, full typecheck, build, mesa-cliente-cuenta PostgreSQL integration (count verified independently by ChatGPT) · review approved
PUSH=33b60800..51a14e80 testing-codex (22:11:53 UTC, ff verified, no force; no prisma/ changes) · codex/terminal-caja = 51a14e80 · main unchanged a3000e92 (Production) · local doc 50cdcdd1 and later NOT pushed
RAILWAY_TESTING=DeliGO Copy a0f1c8a9 SUCCESS (Compiled 19.2s; Ready 86 ms 22:13:55Z) · Review Moderation Expiry 4f0d42fa SUCCESS · chat en vivo 7b53f0e3 SUCCESS · Mesa Occupancy Cron 7f6cdf3d SKIPPED (watch patterns) — all on commit 51a14e80
MIGRATIONS=«73 migrations found in prisma/migrations» · «No pending migrations to apply.»
SMOKE=GET /api/public/mesa-cuenta: underscore slugs (restaurant mesa 2, t24) 200 sin_sesion (was 400 on 33b60800) · fake cookie 200 sin_sesion · paola-vinal 200 sin_sesion · Paola-Vinal (exact, no normalization) 200 sin_sesion · 160 chars 200 · 161 chars / space / ../ / mesa 0 → 400 · every response Cache-Control private, no-store and without account data · POST /api/public/mesa-geofence without location: underscore slug 200 status missing, occupancyReady false, no occupancy cookie · invalid slug and 161 chars → 400 · 0 HTTP 5xx, no runtime errors after boot
LIMITS=no orders, occupancies or real sessions created; account display with a real credential is covered by the focused manual certification R1–R6
```

## T7-F5 (enlaces y QR de mesas en Terminal y Salón personal; P0-B unificada F-T7-12) — TESTING deploy (2026-12-02, Claude Code)

```text
AUTHORIZATION=operator «T7-F5 — Integración en TESTING y registro de T7-F18» (33b60800 only, ff, no force)
CANDIDATE=33b60800291882e729846731dff9756ca0563729 · CI 46947722023 / job 143700493056 (1504 passed, 0 failed, 117/117; verified independently by ChatGPT) · review approved
PUSH=a3000e92..33b60800 testing-codex (19:15:44 UTC, ff, no force; no prisma/ changes) · codex/terminal-caja = 33b60800 · main unchanged a3000e92 (Production) · local docs 480ad7ca and later NOT pushed
RAILWAY_TESTING=DeliGO Copy 61b43553 SUCCESS (Compiled 20.9s; Ready 108 ms 19:17:41Z; SUCCESS 19:17:43Z) · Review Moderation Expiry 9a4a550f SUCCESS · chat en vivo c657eba4 SUCCESS · Mesa Occupancy Cron 8504038a SKIPPED (watch patterns)
MIGRATIONS=pre-deploy log of 61b43553: «73 migrations found in prisma/migrations» · «No pending migrations to apply.» (73 directories in the repo, none added)
SMOKE=/login, /operaciones/salon, /operaciones/mi-panel/[slug]/salon 200 (/ 307) · Terminal panel GET 401 without cookie, with fake Terminal cookie, with only fake operational or owner cookie, with slug/negocioId in the URL · personal panel GET 401 «sin_sesion» without cookie, with fake operational cookie, with only fake Terminal/owner cookies and with both · POST/PUT/PATCH/DELETE 403 without Origin and 405 with own Origin (no write handlers) · deployed client chunks of both staff pages contain the new dialog («QR y enlace», P0-B notice) · 0 HTTP 5xx, no runtime errors after boot
LIMITS=no real sessions or data used; owner panel bundle is lazy-loaded (not verifiable without a session) — covered by build/CI and manual Q4/Q6/Q8
```

## F-T7-01/02/09 — Production deploy (2026-12-02, Claude Code)

```text
AUTHORIZATION=operator «F-T7-01/02/09 — Autorización de publicación en Production» (a3000e92 only, ff, no force) · manual certification 18/18 approved
PUSH=ac0b04de..a3000e92 main (17:47:58 UTC; carries docs b9e2d987, cacdc776, ca271ecc) · main = testing-codex = codex/terminal-caja = a3000e92 · no prisma/ changes, no backup/rehearsal (per authorization)
RAILWAY_PRODUCTION=DeliGO e601ee39 SUCCESS (Compiled 18.8s; 73 migrations found, no pending migrations; Ready 68 ms) · Review Moderation Expiry 29e6de73 SUCCESS · chat en vivo 46ef8835 SUCCESS · Mesa Occupancy Cron c6b47906 SKIPPED
STORAGE=Cloudinary variable names present on DeliGO production (values not read)
SMOKE=deligo.ar pages 200 (/ 307 → /cliente/) · personal attachment POST 401 without/with fake operational cookie (cleared), 401 with only fake owner/Terminal cookies, 403 foreign Origin, GET 405 · Terminal attachment POST 401 · /api/upload with selector 401 · reads 404 generic · chat 401 · no files, orders or messages created · 0 HTTP 5xx
CI_MAIN=46934632704 / job 143652764420 (push on main, a3000e92) SUCCESS — 113/113 steps
```

## F-T7-01/02/09 (adjuntos PyR persistentes, chat con varias sesiones, paridad de adjuntos PyR personal) — TESTING deploy (2026-12-02, Claude Code)

```text
CANDIDATE=a3000e928a07f3c3b958981ea92511117d5aac28 · CI 46820942059 / job 143254205726 (1449 passed, 0 failed, 113/113; verified independently by ChatGPT) · review approved
PUSH=fa425d7f..a3000e92 testing-codex (06:05:41 UTC, ff, no force; no prisma/ changes) · main unchanged ac0b04de
RAILWAY_TESTING=DeliGO Copy 5d4c76c0 SUCCESS (Compiled 18.6s; Ready 83 ms) · Review Moderation Expiry 16ee7cc3 SUCCESS · chat en vivo e756cb1b SUCCESS · Mesa Occupancy Cron e64a2546 SKIPPED
MIGRATIONS=73 in repo, none added; pre-deploy output not present in the queried logs for 5d4c76c0 (previous deploy 5abd0b8d: 73 found, no pending)
SMOKE=pages 200 · personal attachment POST 401 without/with fake operational cookie (cookie cleared), 401 with only fake owner/Terminal cookies, 400 without slug, 403 foreign Origin · Terminal attachment POST 401 · reads 404 generic · 0 HTTP 5xx in the last hour
```

## F-T7-01/02 (adjuntos persistentes de PyR y del chat con varias sesiones) — TESTING deploy (2026-12-02, Claude Code)

```text
CANDIDATE=fa425d7f165feb43324750fbb7d533c9de32871e · CI 46816306844 / job 143238690477 (1429 passed, 0 failed, 112/112) · ChatGPT review approved
PUSH=ac0b04de..fa425d7f testing-codex (05:27:39 UTC, ff, no force) · main unchanged ac0b04de
RAILWAY_TESTING=DeliGO Copy 5abd0b8d SUCCESS (73 found, no pending migrations; Ready 149 ms) · Review Moderation Expiry 6b24b465 SUCCESS · chat en vivo 52ccf5fc SUCCESS · Mesa Occupancy Cron 3854537c SKIPPED
STORAGE=Cloudinary variables defined (names only)
SMOKE=pages 200 · PyR attachment POST 401 · attachment reads 404 generic (by design) · /api/upload with selector 401 without/with fake sessions · chat 401 · 0 HTTP 5xx
```

## Nunito local (sin Google Fonts en el build) — Production deploy (2026-12-02, Claude Code)

```text
AUTHORIZATION=operator «Nunito local — Autorización de publicación en Production» (ac0b04de only, ff, no force; b9e2d987 excluded) · visual certification N1–N5 APPROVED in TESTING
PUSH=7205b178..ac0b04de main (04:58:48 UTC) · main = testing-codex = ac0b04de
RAILWAY_PRODUCTION=DeliGO 7feb223d-ccd2-47fe-ba24-4f041c24a353 SUCCESS (Compiled successfully 17.5s, no font download; 73 found, no pending migrations; Ready 129 ms) · Review Moderation Expiry 8b1819a4 SUCCESS · chat en vivo 987b0d68 SUCCESS · Mesa Occupancy Cron 42d45d19 SKIPPED (watch patterns)
SMOKE=deligo.ar pages 200 with local WOFF2 preload, 0 Google Fonts references · WOFF2 200 font/woff2 100924 B, SHA-256 identical to the repo blob, immutable cache · 7 @font-face 300–900 · browser: fonts loaded, single local font request, only the expected 401 · Caja APIs 401 without session · 0 HTTP 5xx · no data written
CI_MAIN=46813729897 / job 143230065695 (push on main, ac0b04de) SUCCESS — 110/110 steps
```

## Nunito local (sin Google Fonts en el build) — TESTING deploy (2026-12-02, Claude Code)

```text
CANDIDATE=ac0b04de866ab547e8f17b4a4c60e7bde91b708c · CI 46811712447 / job 143223305904 (1391 passed, 0 failed, 110/110) · ChatGPT review approved
PUSH=7205b178..ac0b04de testing-codex (04:51:23 UTC, ff, no force) · main unchanged 7205b178
RAILWAY_TESTING=DeliGO Copy a58fc0b1 SUCCESS (Compiled successfully 18.3s, no font download; 73 found, no pending migrations; Ready 70 ms) · Review Moderation Expiry 05128cb4 SUCCESS · chat en vivo 933c375e SUCCESS · Mesa Occupancy Cron 11140522 SKIPPED (watch patterns)
SMOKE=pages 200 with local WOFF2 preload · WOFF2 200 font/woff2 100924 B, SHA-256 identical to repo, immutable cache · 7 @font-face 300–900 · 0 Google Fonts references · browser: fonts loaded, single local font request · 0 HTTP 5xx
```

## T7-F4 Catálogo de productos para empleados — Production deploy (2026-12-01/02, Claude Code)

```text
AUTHORIZATION=operator «T7-F4 — Autorización definitiva de publicación en Production» (7205b178 only, ff, no force) + «Autorización de redespliegue único en Production» (DeliGO only, once)
PRECONDITIONS=main 6a4215fe · testing-codex 7205b178 · ff · backup deligo-production-pre-t7-f4-20261201T234456Z.dump SHA256 adfaf79a13e99c9e5f7777910a2329e52f9eb4012dd98b1e3b14b9d974c452d3 PASS + rehearsal PASS · no non-GET traffic after the backup
PUSH=6a4215fe..7205b178 main (2026-12-01 23:54:06 UTC) · main = testing-codex = 7205b178
RAILWAY_PRODUCTION_1=DeliGO 3ee83765-e1e0-4f9f-a698-554d03ce1fe0 FAILED at BUILD (Turbopack next/font/google Nunito: «Can't resolve '@vercel/turbopack-next/internal/font/google/font'»; no container, no pre-deploy; 31fe0ca0 kept serving 6a4215fe, DB still 72) · chat en vivo 9e7b4914 SUCCESS · Mesa Occupancy Cron 1b0bc362 SUCCESS · Review Moderation Expiry 8828d1a7 SUCCESS (none reads empleados; compatible with 72)
RAILWAY_PRODUCTION_2=one authorized redeploy: DeliGO e0d2d245-db35-4142-b06f-0ec82139dcd1 SUCCESS commitHash 7205b178 (73 found, applied ONLY 20261201120000_t7_f4_stock_inicial, Ready 94 ms); secondary services not redeployed; crons ran with errors 0
SMOKE=deligo.ar / 307 · /cliente/ 308 · /login /operaciones/caja 200 · catalogo/altas 401 (also fake terminal) · catalogo/imagen 403 without Origin, 401 with own Origin · catalogo, productos, /api/upload 401 · 0 HTTP 5xx · no data created
CI_MAIN=46774067727 / job 143094821001 (push on main, 7205b178) SUCCESS — 110/110 steps
POST_VERIFIER=verificacion-production-t7-f4-20261202T001049Z.json PASS, no failures, no warnings (operator; finished after Ctrl+C, JSON saved, cause not determined)
```

## T7-F4 Catálogo de productos para empleados — TESTING deploy (2026-12-01, Claude Code)

```text
BACKUP=deligo-testing-pre-t7-f4-20261201T223545Z.dump SHA256 c5399ad4738c73073760ab153a48a1f84d1b7f74e07539df17d62c029497e516 PASS · rehearsal PASS (verifier CHECK comparison normalized only modulo AND/OR associativity after restore)
PUSH=6a4215fe..7205b178 testing-codex (22:53:49 UTC, ff)
RAILWAY_TESTING=DeliGO Copy e4230451 SUCCESS (applied ONLY migration 73, Ready 84 ms) · Review Moderation Expiry bd53c9f3 · chat en vivo 02cf2c40 · Mesa Occupancy Cron aa1c6eee — all SUCCESS on 7205b178
SMOKE=new routes 401/403 without session · 0 HTTP 5xx · post verifier PASS_CON_AVISOS (justified) · manual certification 24/0, D4 deferred
```

## T7-F3 Imágenes de productos en Caja — Production deploy (2026-12-01, Claude Code)

```text
AUTHORIZATION=operator «T7-F3 — Publicación definitiva en Production»: only the certified 6a4215fe to main (fast-forward, no force); no extra backup/rehearsal (no schema or financial logic change)
CERTIFICATION=operator, TESTING, exact SHA 6a4215fe: I1–I4 (upload, replace, remove, Cloudinary storage from Inventario) and C1–C7 (display in owner Caja, personal Caja, terminal, dark mode) APPROVED 11/11, no observations · CI 46575979186 / job 142398435050 (1330 tests, 105/105, typecheck and build) verified by ChatGPT
PRECONDITIONS=main ac39101f · testing-codex 6a4215fe · ff · no prisma changes · Production healthy before the push
PUSH=ac39101f..6a4215fe main (04:46:16 UTC) · main = testing-codex = 6a4215fe
RAILWAY_PRODUCTION=DeliGO 31fe0ca0-b39b-48bf-b22a-4238dd041e3a SUCCESS commitHash exact (72 found, no pending migrations, Ready 166 ms; 3f45339a REMOVED, rollback-capable) · Review Moderation Expiry 4f3611df SUCCESS (built fine) · chat en vivo 5dd168f3 SUCCESS · Mesa Occupancy Cron 7e2f28fa SKIPPED (stays ddb905c7 on ac39101f, last run OK 04:45 UTC)
SMOKE=deligo.ar / 307 · /login /cliente /api/negocios /operaciones/caja /operaciones/activar 200 · owner catalog, PIN routes and POST /api/upload?actorFamily=negocio 401 without session · 0 HTTP 5xx · no sales or data changes
CI_MAIN=46578130514 / job 142405656878 (push on main, 6a4215fe) SUCCESS — 105/105 steps
```

## T7-F3 — upload auth fix TESTING deploy (2026-12-01, Claude Code)

```text
AUTHORIZATION=operator «T7-F3 — Despliegue de corrección de autenticación en TESTING»: only 6a4215fe to testing-codex (fast-forward)
PRECONDITIONS=testing-codex 6314da35 · ff · CI 46575979186 / job 142398435050 SUCCESS (1330 tests, 105/105, full typecheck and build OK) · no prisma changes
PUSH=6314da35..6a4215fe testing-codex (04:34:16 UTC) · main untouched (ac39101f)
RAILWAY_TESTING=DeliGO Copy 562842e8 SUCCESS commitHash exact (72 found, no pending migrations, Ready 127 ms) · chat c0fd9947 SUCCESS · Review Moderation Expiry 28853365 SUCCESS (built fine this time) · Mesa Cron 06f5e34f SKIPPED (stays d2f43394)
SMOKE=/ 307 · public pages 200 · owner/cashier catalog and PIN 401 without session · POST /api/upload?actorFamily=negocio without session 401 (selector grants nothing) · 0 HTTP 5xx
PENDING=operator resumes I1–I4 and C1–C7
```

## T7-F3 — final candidate TESTING deploy (2026-12-01, Claude Code)

```text
AUTHORIZATION=operator «T7-F3 — Despliegue de candidata definitiva en TESTING»: only 6314da35 to testing-codex (fast-forward)
PRECONDITIONS=testing-codex b1126006 · ff · CI 46572505675 SUCCESS (1257 tests, 102/102) · no prisma changes
PUSH=b1126006..6314da35 testing-codex (04:06:20 UTC) · main untouched (ac39101f)
RAILWAY_TESTING=DeliGO Copy 9704aec2 SUCCESS commitHash exact (72 found, no pending migrations, Ready 69 ms) · chat 903e1400 SUCCESS · Mesa Cron 6e3b7b70 SKIPPED · Review Moderation Expiry 187a1f21 FAILED at build (Google Fonts / Nunito, same as Production c00585ed); 71099c70 (b1126006) stays active, last run OK 04:01 UTC; not retried
SMOKE=/ 307 · public pages 200 · owner/cashier catalog, PIN and POST /api/upload without session 401 · 0 HTTP 5xx
REVIEW_EXPIRY_RETRY=operator authorized ONE retry → redeploy of 187a1f21 (same SHA) → cf6e66bb-a6e7-41e4-bcd6-6e3b6d2a10fd SUCCESS commitHash 6314da35 (04:12 UTC); 71099c70 REMOVED
PENDING=joint manual certification (upload/replace/remove in Inventario + display in the three Cajas)
```

## T7-F3 Imágenes de productos en Caja — TESTING deploy (2026-12-01, Claude Code)

```text
AUTHORIZATION=operator «T7-F3 — Autorización de despliegue en TESTING»: only b1126006 to testing-codex (fast-forward); no backup/rehearsal (visual only, no migration)
PRECONDITIONS=testing-codex ac39101f · ff · CI 46568654083 SUCCESS (1235 tests, 100/100) · no prisma changes
PUSH=ac39101f..b1126006 testing-codex (03:40:30 UTC) · main untouched (ac39101f)
RAILWAY_TESTING=DeliGO Copy 752feb4f SUCCESS commitHash exact (72 found, no pending migrations, Ready 65 ms) · chat 051af1c8 SUCCESS · Review Expiry 71099c70 SUCCESS · Mesa Cron 37fa39aa SKIPPED (stays d2f43394, last run OK)
SMOKE=/ 307 · public pages 200 · owner/cashier catalog and PIN routes 401 without session · POST identification without origin 403 · 0 HTTP 5xx
PENDING=focused manual certification of images (owner Caja, personal Caja, terminal)
```

## T7-F2 Terminal de Caja — Production deploy (2026-12-01, Claude Code)

```text
AUTHORIZATION=operator «T7-F2 — Autorización definitiva de publicación en Production»: only git push origin ac39101f…:refs/heads/main (fast-forward, no force, no later docs commits)
BACKUP=deligo-production-pre-t7-f2-20261201T024340Z.dump SHA-256 dfd5d9997ff212b5b3a0bb0387c630272eb9f27e7c84a769213c2ecf7751289f PASS (0 failures, 0 warnings, 0 TESTING businesses; corrected QA marker) · rehearsal ensayo-production-t7-f2-20261201T025142Z.json PASS (only migration 72, 103/103 Prisma models)
KEY=operator set its own CAJA_PIN_ENCRYPTION_KEY on Production DeliGO (value never read) → variable redeploy d3bbb704 SUCCESS on f0a04f9d («No pending migrations», Ready) before the push
PRECONDITIONS=main f0a04f9d · testing-codex ac39101f · ff (18 commits) · re-checked immediately before pushing
PUSH=f0a04f9d..ac39101f main (02:57:14 UTC) · main = testing-codex = ac39101f
RAILWAY_PRODUCTION=DeliGO 3f45339a-17b7-4655-ae4d-7de7f9b07453 SUCCESS commitHash exact (pre-deploy: 72 found, ONLY 20261130120000_t7_f2_terminal_caja applied; Ready in 68 ms; d3bbb704 REMOVED, rollback-capable) · chat en vivo 695c0e7b SUCCESS · Mesa Occupancy Cron ddb905c7 SUCCESS
INCIDENT=Review Moderation Expiry c00585ed FAILED at build: Turbopack could not resolve next/font/google (Nunito, 35 «Module not found … @vercel/turbopack-next/internal/font/google/font» errors) — the same SHA built fine for DeliGO and Mesa Cron in the same push and for TESTING: Google Fonts fetch during the build, not code · the service stays on 08009a6e (f0a04f9d) SUCCESS, last run succeeded (02:03 UTC); not redeployed (needs operator decision)
SMOKE=deligo.ar / 307 → /cliente 200 · /login 200 · /operaciones/caja 200 · /api/operativo/pin-caja, /api/negocio/empleados/pin-caja, /api/operativo/caja/<slug>/turno 401 without session · POST identificacion with own Origin 401 · POST PIN/identification without Origin 403 · 0 HTTP 5xx · Postgres: only old-container SSL EOF at the switchover · note: the app's request logger records the middleware status (200) for requests the handler then answers 401/404
PENDING=operator read-only verifier production-verificacion-t7-f2.ps1 -Respaldo <dump above> · decision on Review Moderation Expiry · ChatGPT: automatic CI of main · USB reader physical test (no sale)
POST_VERIFIER=operator verificacion-production-t7-f2-20261201T030625Z.json PASS (0 failures, 0 warnings): 72/72 migrations, checksums match, 104 tables (2 new, empty), 101 previous tables unchanged per row, nothing granted automatically
CI_MAIN=46564924694 (job 142361360635) push on main ac39101f SUCCESS — 1212 tests, 0 failures, 98/98 (verified by ChatGPT) · T7-F2 CLOSED by the operator
REVIEW_EXPIRY_RETRY=operator authorized ONE retry → redeploy of c00585ed (same SHA) → bee8e84a-ea34-46e7-8017-76fc7432c0f0 SUCCESS commitHash ac39101f (03:09 UTC), 08009a6e REMOVED · cronReady: first run on ac39101f at its next scheduled execution (not forced)
```

## T7-F2 Terminal de Caja — TESTING deploy (2026-11-30, Claude Code)

```text
AUTHORIZATION=operator «T7-F2 — Autorización de despliegue en TESTING»: only 945ea408 to testing-codex (fast-forward)
BACKUP=deligo-testing-pre-t7-f2-20261130T233519Z.dump SHA-256 79e6cce4835fdc1b2f28cbaeef236179321635c85de3d993806277546d66df3d PASS (71 migrations, T7-F2 tables absent)
PRECONDITIONS=testing-codex f0a04f9d · ff (15 commits, only migration 72 new) · CI 46502905768 SUCCESS · previous variable redeploy c35036aa SUCCESS
PUSH=f0a04f9d..945ea408 testing-codex (23:42 UTC) · main untouched (f0a04f9d)
RAILWAY_TESTING=DeliGO Copy 5e7519c3 SUCCESS commitHash exact (pre-deploy: 72 found, ONLY 20261130120000_t7_f2_terminal_caja applied; Ready in 126 ms) · chat 4134c303 · Mesa Cron d2f43394 · Review Expiry d3e4d550 SUCCESS
SMOKE=/ 307 · /login /cliente /api/negocios /operaciones/caja /operaciones/activar 200 · new terminal/PIN routes 401 without session · mutating requests without origin 403 · /api/testing/t24-physical-witness 404 · 0 HTTP 5xx
PENDING=operator read-only verifier testing-verificacion-t7-f2.ps1, then the focused manual certification
```

## T7-F1 Retiros personales — Production deploy (2026-11-28, Claude Code)

```text
AUTHORIZATION=operator «T7-F1 — Autorización definitiva de Production»: git push origin f0a04f9d…:refs/heads/main (fast-forward, no force)
BACKUP=deligo-production-pre-t7-f1-20261128T015520Z.dump SHA-256 ae85363267d68b49967149ccff88ed8fb01afdc60574bf5980ad29b8b311483f (PASS) · still current at push time: no API request after 01:25 UTC and both crons wrote nothing (scanned 0, expired 0 at 02:01/02:02) · isolated rehearsal PASS
PRECONDITIONS=main 697dfd7e · ff possible (11 commits, only migration 71 new) · CI 46090694070 + 46091903435 SUCCESS on the exact SHA · DeliGO 94e9cc9e, no staged changes
PUSH=697dfd7e..f0a04f9d main (02:03:58 UTC) · main = testing-codex = f0a04f9d
RAILWAY_PRODUCTION=DeliGO 1f008b22-80dc-4dd1-b3a0-c9620169a114 SUCCESS commitHash exact (pre-deploy on postgres.railway.internal: 71 found, ONLY 20261127200000_t7_retiros_personales applied; Ready in 71 ms; 94e9cc9e REMOVED, rollback-capable) · Review Moderation Expiry 08009a6e SUCCESS · Mesa Occupancy Cron b97c9d3a SUCCESS · chat en vivo 3831b1ce SUCCESS (/health 200)
SMOKE=deligo.ar / 307 · /login 200 · /cliente 200 · /api/negocios 200 · auth, owner, cashier and the new withdrawal routes 401 without session · /api/testing/t24-physical-witness 404 · 0 5xx · Postgres: only old-container SSL EOF at the switchover
CI_MAIN=46096212015 (job 140828017669) SUCCESS 92/92 — first CI run on main (T7 trigger)
PENDING=operator read-only verifier production-verificacion-t7-f1.ps1 to close T7-F1
```

## T7-F1 Retiros personales — Railway TESTING deploy (2026-11-28, Claude Code)

```text
AUTHORIZATION=operator: fast-forward testing-codex to f0a04f9d0658de3c246b9cf641d8b482a17c2ef8 (no force, no new commits) after the PASS backup
BACKUP=deligo-testing-pre-t7-f1-20261128T010940Z.dump 1575892 bytes SHA-256 fe001c6bd480248925db7916df39ac0339508c7e9a5023ca51c8198b90f64170 (PASS, 70 migrations; old-shift fingerprint 3ab2f4d3… justified by the operator: demo cash outflows of $500 and $800 on 2026-11-27 20:10–20:12 UTC) · first run 010325Z kept as evidence (FAIL only on that fingerprint)
CI=46090694070 (job 140810650765) SUCCESS 92/92 on the exact SHA
PUSH=697dfd7e..f0a04f9d testing-codex (01:12:11 UTC)
RAILWAY_TESTING=DeliGO Copy 50bc9e11-409f-4b31-803f-1c98ab541797 SUCCESS commitHash exact (pre-deploy: 71 found, ONLY 20261127200000_t7_retiros_personales applied; Ready in 67 ms; 4b6607b0 REMOVED) · chat 4d28b77a SUCCESS · Mesa Cron 88b32251 SUCCESS (run 01:17 errors 0) · Review Expiry c11be199 SUCCESS
SMOKE=/ 307 · /login 200 · /api/negocios 200 · auth/owner/cashier and the 5 new withdrawal routes 401 without session (same as ventas/egresos) · 0 5xx in the last hour · Postgres: only old-container SSL EOF at the switchover
DATA_CHECK=read-only verifier testing-verificacion-t7-f1.ps1 (operator; dry-run on an isolated copy of the backup + migration 71: PASS — 71 migrations, 1 applied, checksums OK with the 2 documented historical TESTING drifts pinned, 94/94 previous tables identical, 102 tables, 0 employees with the new permission, 0 withdrawals)
MAIN=697dfd7e unchanged · PRODUCTION=untouched
```

## T7 — methodology activation · release tag · docs branch (2026-11-27, Claude Code)

```text
TAG=prod-2026-11-27-697dfd7e (annotated) → 697dfd7e6516f22e98597ab07021f30b23e6849a (Production = TESTING stable version)
DOCS_BRANCH=codex/t7-metodologia (remote; no Railway service tracks it): 90114b0c docs(t6) → docs(t7) → ci(t7) workflow trigger main/testing-codex/codex/**
MAIN=697dfd7e unchanged · TESTING_CODEX=697dfd7e unchanged · DEPLOYMENTS=none (tag pushes and codex/** branches do not deploy; the branch push only runs CI)
RULESETS=prepared in .github/rulesets/ (probe + main/testing-codex), NOT active — import and probe pending (operator)
```

## T6 — Production deploy · STABLE VERSION 697dfd7e (2026-11-27, Claude Code)

```text
AUTHORIZATION=operator «T6 — Autorización definitiva de despliegue en Production»: git push origin 697dfd7e…:refs/heads/main (fast-forward, no force/reset, no code change)
PRECONDITIONS=main 42ca5005 · testing-codex 697dfd7e · ff possible · CI 45957409404 + 45958296996 SUCCESS on 697dfd7e6516f22e98597ab07021f30b23e6849a · no staged Railway changes · Production traffic quiet, 0 5xx
BACKUP=deligo-production-pre-t6-20261127T192716Z.dump 226048 bytes SHA-256 e8346a85d44ee3c5ca57a8fdd4ee23a8e719a971c01c84ee0303af212a2c2769 (34 migrations, 48 tables, 1720 rows; identical row by row to the rehearsal base) · earlier 191559Z kept
PUSH=42ca5005..697dfd7e main (19:31:52 UTC)
RAILWAY_PRODUCTION=DeliGO 94e9cc9e-5be5-44e9-ac64-b557fb84f784 SUCCESS commitHash exact (pre-deploy: 70 found, 36 applied, «All migrations have been successfully applied»; Next.js Ready 65 ms; ccc2184a REMOVED, rollback-capable) · Mesa Occupancy Cron 33caa6ae SUCCESS (run 19:47 errors 0) · Review Moderation Expiry 42d42576 SUCCESS (run 20:03 errors 0) · chat en vivo 6740eb42 SUCCESS (listening, /health 200) · no service skipped · no forced redeploy · no config/variable change
VERIFICATION=production-verificacion-t6.ps1 (operator, read-only) PASS_CON_AVISOS 0 failures · smoke deligo.ar OK · 0 5xx · Postgres log: only checkpoints + old-container SSL EOF at switchover
CI_MAIN=none (workflow does not trigger on main — F-T6-03)
STABLE_VERSION=697dfd7e = Production = TESTING (tag prod-2026-11-27-697dfd7e created in T7)
```

## T5 — release candidate deployed to Railway TESTING (2026-11-27, Claude Code)

```text
AUTHORIZATION=operator: push 697dfd7e:refs/heads/testing-codex after backup (fast-forward, no force)
BACKUP=deligo-testing-pre-t5-20261127T072254Z.dump SHA-256 7e0ee7200cb99350d47e987b246604f1dd23bfc92fe57af1116bbd543fd0c88e (PASS, 70 migrations)
PUSH=1a3c33f5..697dfd7e testing-codex
RAILWAY_TESTING=DeliGO Copy 4b6607b0-e7a6-4293-9712-2df173788f33 SUCCESS commitHash 697dfd7e · chat f8094b5d · Review Expiry 6d9799a6 · Mesa Cron a095dd6e SKIPPED (watch patterns; 9b61b81c stays active) · no new migrations (70)
CI=45957409404 (codex/release-candidata) + 45958296996 (testing-codex) SUCCESS, 995 tests
```

## T4 (F10-D1 + Caja/Administración) — Railway TESTING deploy (2026-11-27, Claude Code)

```text
AUTHORIZATION=operator: push 1a3c33f5:refs/heads/testing-codex after backup (fast-forward, no force, no new commits)
COMMITS=8c313cc4 feat(f10-d1) · db37ecd7 feat(nav) · 53695837 docs(t4) · 4cad4f15 test(f10-d1) contracts · 1a3c33f5 test(t4) P2-T48 + SQL concurrency
CI=branch run 45947494692 (job 140335441233) SUCCESS 86/86 on 1a3c33f5 (earlier 45946136835 / 45946595327 failed: two exact contracts, then P2-T48 flaky fixture — both fixed)
BACKUP=deligo-testing-pre-t1-t3-20261127T054927Z.dump 1531774 bytes SHA-256 2aea210f5276dd578e504f676591056187cf2ce09bf3d8f01551504dbcbf851c (PASS, 69 migrations; re-verified by the session)
PUSH=d72f8bdf..1a3c33f5 testing-codex (05:51:59 UTC)
RAILWAY_TESTING=DeliGO Copy 83c3f9d1-cd0a-459a-a747-62579cdd6f01 SUCCESS commitHash 1a3c33f5 exact · pre-deploy applied ONLY 20261127120000_f10_d1_conciliacion_recupero_egresos (70 migrations) · Mesa Cron 9b61b81c · Review Expiry 7561868e · chat 4792ce61 all SUCCESS
CI_TESTING_CODEX=45948321671 SUCCESS · PRODUCTION=unchanged (main 42ca5005, DeliGO ccc2184a)
```

## Occupancy revalidation fix — Railway TESTING deploy (2026-11-27, Claude Code)

```text
AUTHORIZATION=operator: deploy d72f8bdf to TESTING only (backup first, fast-forward, no force)
CI=branch run 45936472239 (job 140300722398) SUCCESS 83/83 on d72f8bdf
BACKUP=deligo-testing-pre-t1-t3-20261127T035654Z.dump 1530751 bytes SHA-256 78d22059eb33cc8a3db4742c68269d7ab4cb2c567c8ebf3bbb1a18402ea5bdf4 (PASS; re-verified by the session)
PUSH=32cddd1e..d72f8bdf testing-codex (03:58:56 UTC)
RAILWAY_TESTING=DeliGO Copy 87d1c139-94d7-44ff-ac41-4cf52e46ae38 SUCCESS commitHash d72f8bdf exact · chat 4f259881 · Review Expiry bf583fbf SUCCESS · Mesa Cron b15d83f2 SKIPPED (bb2bb286 stays active) · 69 migrations, none pending · Ready, 0 5xx
CI_TESTING_CODEX=45937251271 SUCCESS · PRODUCTION=unchanged (main 42ca5005)
```

## T1–T3 — joint Railway TESTING deploy (2026-11-27, Claude Code)

```text
AUTHORIZATION=operator: joint T1–T3 deploy to TESTING only (backup first; push 32cddd1e:refs/heads/testing-codex, no force)
PRECONDITIONS=CI 45929338889 SUCCESS on 32cddd1e · testing-codex 327d6c73 · main 42ca5005 · fast-forward (30 commits) · no new migrations (69)
BACKUP=operator ran testing-respaldo-t1-t3.ps1 → deligo-testing-pre-t1-t3-20261127T024352Z.dump SHA-256 28453218c77ac92d3d78d7c756537957df4bcb8c43d84420acc38e01d0ed910c (re-verified by the session without credentials)
PUSH=327d6c73..32cddd1e testing-codex (02:45:49 UTC)
RAILWAY_TESTING=DeliGO Copy 084d76ad-9c0e-4534-bf7a-db0d0c650a95 SUCCESS commitHash 32cddd1e exact · chat 330198ee · Review Expiry 08603b56 · Mesa Cron bb2bb286 SUCCESS · "No pending migrations to apply" · Ready, 0 5xx
CI_TESTING_CODEX=45930242578 SUCCESS · PRODUCTION=unchanged (main 42ca5005; DeliGO ccc2184a)
FOLLOW_UP=fix 8eacd113 on codex/estabilizacion-final (CI pending), not deployed
```

## T3 — CI-only pushes of codex/estabilizacion-final (2026-11-27, Claude Code)

```text
AUTHORIZATION=operator: push only codex/estabilizacion-final for CI during T3 (no deploy); K2 test correction authorized (alternative B)
PUSHES=8ca2053e..d8a445ed · d8a445ed..85044624 · 85044624..3eb53576 (fast-forward, no force) · then the final docs commit
CI_RUNS=45924972870 (d8a445ed, failure: T3 fixture) · 45925393874 (85044624, failure: 23-A1 K2) · 45928752129 job 140276213538 (3eb53576, success 82/82 steps — final)
RAILWAY_CHECK=read-only by IDs: no service follows codex/estabilizacion-final; TESTING DeliGO Copy on testing-codex 327d6c73 (8ac0f58f); Production main 42ca5005 (ccc2184a)
DEPLOY=NONE · main 42ca5005 and testing-codex 327d6c73 unchanged
```

## T2 — CI-only pushes of codex/estabilizacion-final (2026-11-26, Codex; recorded by Claude Code)

```text
AUTHORIZATION=operator: push only codex/estabilizacion-final for CI during T2 (no deploy; authorization limited to T2)
BRANCH_HEAD=8ca2053eb635d1a2c2ce7fa54bebf0eba14c1e69 (remote matches) · main 42ca5005 and testing-codex 327d6c73 unchanged
CI_RUNS=45918851134 (e8a24002, fail: revocation probe predicate) · 45919159203 (1a6df234, fail: P2010/40001) · 45919595597 (f3f8b185, fail: stock baseline) · 45919963626 (fd80bad8, success 805/0/0) · 45920504402 (cee9f94b, success 805/0/0) · 45921529454 job 140253127200 (8ca2053e, success 805/0/0 — final)
DEPLOY=NONE (workflow has no deploy step; Railway TESTING deploys only from testing-codex)
```

## F4-B justified prices — testing-codex integration + Railway TESTING (2026-11-04)

```text
AUTHORIZATION=explicit operator authorization: fast-forward codex/f4-b-justified-prices into testing-codex and deploy Railway TESTING only; later exactly ONE redeploy of 2bc0a93
INTEGRATION=git push origin 2bc0a93e8d509ad2223a4f618808ab66886c675f:refs/heads/testing-codex (fast-forward eb0699c..2bc0a93, no force, no merge commit)
COMMITS_INTEGRATED=242eac9, 4ac3ccc, 687b972, 2bc0a93 (docs commits 3613091 / 6cb3d92 NOT included)
CI_TESTING_CODEX=41907431414 SUCCESS on 2bc0a93 (task-branch run 41905317121 SUCCESS on the same SHA)
RAILWAY_TESTING_DEPLOY_1=b17858a2-a547-496c-b26b-9fe7bd9ee6e4 FAILED at BUILD (Turbopack next/font/google Nunito, src/app/layout.tsx unchanged; transient)
RAILWAY_TESTING_DEPLOY_2=51e10854-8686-45f4-8112-81d5fe528508 SUCCESS (single authorized redeploy, commitHash 2bc0a93e8d509ad2223a4f618808ab66886c675f exact match, branch testing-codex)
MIGRATIONS=50 found; 20261105120000_f4_b_justified_replacement_prices applied once; «All migrations have been successfully applied»
SMOKE=/ 307 · GET caja ventas / historial / notificaciones without session 401 · POST correcciones without session 401 · POST cashier devoluciones without session 403 (origin guard)
LOGS=startup Ready, no errors / exceptions / Prisma codes in the deploy logs
PREVIOUS_TESTING_DEPLOYMENT=81b6735a (eb0699c) served until replaced, now REMOVED
PRODUCTION=NOT touched · main 42ca500 unchanged · Railway connector not used (CLI linked to amiable-rejoicing / TESTING)
```

## P2 — PRODUCTION RC1 PROMOTION (2026-09-25)

```text
AUTHORIZATION=explicit operator authorization to promote exactly 42ca5005d2ecd412de87e454b52820f38aaec5c0
PROMOTION_METHOD=git push origin 42ca5005d2ecd412de87e454b52820f38aaec5c0:refs/heads/main (pure fast-forward, no --force, no merge commit)
PUSH_RESULT=ff4cc2f..42ca500 -> main (2026-09-25T15:39:42Z)
ORIGIN_MAIN_BEFORE=ff4cc2f875dbf67f7bdfc0229104d8c3c6c08763
ORIGIN_MAIN_AFTER=42ca5005d2ecd412de87e454b52820f38aaec5c0
PRODUCTION_DEPLOYMENT_ID_DELIGO=6bf1ee84-702e-41e1-80a8-d075e3ce9362 (auto, started 15:39:44Z, SUCCESS by 15:44:50Z, commit 42ca5005 exact match)
PRODUCTION_DEPLOYMENT_ID_CHAT=05c53c6d-cc50-49cc-8904-a8cf99470296 (SUCCESS, 42ca5005)
PRODUCTION_DEPLOYMENT_ID_MESA_CRON=9b538ade-c528-496b-a820-ffae485e2802 (SUCCESS, 42ca5005)
PRODUCTION_DEPLOYMENT_ID_REVIEW_EXPIRY=d637f34d-da0f-4364-9fdc-91b968eb2f08 (SUCCESS, 42ca5005)
PREVIOUS_DELIGO_DEPLOYMENT=4c79d31e-97b8-4370-b5a1-7e66c8e742a7 (ff4cc2f8, now REMOVED)
PRODUCTION_MIGRATIONS=preDeployCommand applied exactly 3: 20260912090000_allow_deleted_employee_code_reuse, 20260914100000_account_level_personal_push, 20260921120000_add_superadmin_push_owner — "All migrations have been successfully applied"; post-check prisma migrate status = "Database schema is up to date!"
PRE_PROMOTION_BACKUP=deligo-production-pre-rc1-20260925.dump SHA-256 1f9c566ace469ca175e94205a69a6454c5b26774e5716ece65f4b9fc5d954ac4
HTTP_HEALTH=PASS / LOG_GATE=PASS
ROLLBACK_PATH=redeploy ff4cc2f875dbf67f7bdfc0229104d8c3c6c08763 keeping additive schema (requires new operator authorization)
REPORT=codex-reports/P2_PRODUCTION_RC1_PROMOTION.md
PHYSICAL_PRODUCTION_SMOKE=PASS (operator, 2026-09-25; see P2_PRODUCTION_RC1_FINAL_RELEASE_CLOSEOUT.md)
PRODUCTION_RELEASE_CERTIFIED=SI
```

## P2-T39-R3 — SuperAdmin Web Push delivery (2026-09-21; historical Testing deployment)

```text
R3_COMMIT=a808453fd8ca8120412c4c257ed211098f8ea819
R3_COMMIT_SUBJECT=feat: implement SuperAdmin Web Push delivery (P2-T39-R3)
R3_PUSH_RESULT=SUCCESS origin/testing-codex (fast-forward from e1fee008d326b800cb311f5a65a391601c4dc1ab)
TESTING_DEPLOYMENT_ID=081f9509-2321-4af2-87d2-b65850d9cfb4
TESTING_DEPLOYMENT_STATUS=SUCCESS
TESTING_DEPLOYMENT_COMMIT_MATCH=SI
TESTING_MIGRATIONS=1_APPLIED (20260921120000_add_superadmin_push_owner; additive enum value, no backfill)
TESTING_BOOT_HEALTH=PASS
TESTING_SMOKE=/admin -> 200
ORIGIN_MAIN_AT_THAT_TIME=ff4cc2f875dbf67f7bdfc0229104d8c3c6c08763 (sin cambio por T39-R3)
PRODUCTION_TOUCHED=NO
PUBLIC_RELEASE_AUTHORIZED=NO
```

## P2-T23-R3B — confirmed trajectory playback and replay harness (2026-09-13)

```text
R3B_COMMIT=0f8875f1d285b15f09c788b2dbfba4cdfb21934c
R3B_COMMIT_SUBJECT=feat: play confirmed delivery trajectory batches
R3B_PUSH_RESULT=SUCCESS origin/testing-codex
TESTING_DEPLOYMENT_ID_DELIGO=d8dee0d6-0e2a-408b-bbb4-ad7ed1c50e45
TESTING_DEPLOYMENT_ID_CHAT=b2d0b7c9-5801-44df-9db7-5b65d30a5db8
TESTING_DEPLOYMENT_STATUS=SUCCESS_RUNNING
ORIGIN_MAIN=ff4cc2f875dbf67f7bdfc0229104d8c3c6c08763
PRODUCTION_TOUCHED=NO
PUBLIC_RELEASE_AUTHORIZED=NO
```

## P2-T23-R3A — bounded trajectory transport (2026-09-13)

```text
R3A_COMMIT=2811a94495cb093f6e8c721b58de44c983775c3d
R3A_COMMIT_SUBJECT=feat: add bounded tracking trajectory transport
R3A_PUSH_RESULT=SUCCESS origin/testing-codex
TESTING_DEPLOYMENT_ID_DELIGO=d32ecea3-350b-4c4a-8f73-724223998667
TESTING_DEPLOYMENT_ID_CHAT=c19602d4-843d-48fa-b854-a15a0a904529
TESTING_DEPLOYMENT_STATUS=SUCCESS_RUNNING
TESTING_MIGRATIONS=NO_PENDING_MIGRATIONS
TESTING_BRANCH=testing-codex
ORIGIN_MAIN=ff4cc2f875dbf67f7bdfc0229104d8c3c6c08763
PRODUCTION_TOUCHED=NO
PUBLIC_RELEASE_AUTHORIZED=NO
```

La implementación fue desplegada por el flujo automático posterior al push;
no hubo deploy manual de Railway. Reporte:
`codex-reports/P2_T23_R3A_BOUNDED_TRAJECTORY_TRANSPORT_IMPLEMENTATION.md`.

## P2-T23-R2A — architecture pivot (2026-09-13)

```text
GIT_ACTION=docs-only redesign after aborting uncommitted R2
R2_PREVIOUS_CODE_COMMITTED=NO
R2_PREVIOUS_CODE_PUSHED=NO
R2_PREVIOUS_CODE_DEPLOYED=NO
R2_ABORTED_LOCAL_FILES=5_tracked_files_restored_explicitly
BASELINE_HEAD=7ce19d3d4a60db1b1bd2f86ab967001539e3ec20
ORIGIN_TESTING=7ce19d3d4a60db1b1bd2f86ab967001539e3ec20
ORIGIN_MAIN=ff4cc2f875dbf67f7bdfc0229104d8c3c6c08763
PRODUCT_FILES_CHANGED_FINAL=0
TEST_FILES_CHANGED_FINAL=0
PRISMA_FILES_CHANGED=0
MIGRATION_FILES_CHANGED=0
DATABASE_CHANGED=NO
T23_BATCHING_REQUIRED=SI
T23_RECOMMENDED_ARCHITECTURE=BOUNDED_LOCAL_TRAJECTORY_BATCHING_PLUS_CLIENT_PLAYBACK
PUSH_TARGET=origin/testing-codex
PRODUCTION_TOUCHED=NO
PUBLIC_RELEASE_AUTHORIZED=NO
```

No se implementó endpoint/payload ni se ejecutó deploy funcional. Reporte:
`codex-reports/P2_T23_R2A_TRAJECTORY_BATCHING_ARCHITECTURE_PIVOT.md`.

## P2-T23-A0 — trajectory batching + smooth playback audit/design (2026-09-13)

```text
GIT_ACTION=docs-only A0 report + canonical authority updates
BASELINE_HEAD=8d43cb0bc4f1b21db6f9643d4d5bcdc63150fcd3
PRODUCT_FILES_CHANGED=0
TEST_FILES_CHANGED=0
PRISMA_FILES_CHANGED=0
MIGRATION_FILES_CHANGED=0
FUNCTIONAL_TREE_CHANGED=NO
DATABASE_CHANGED=NO
RAILWAY_MUTATION=NO
PRODUCTION_TOUCHED=NO
PUBLIC_RELEASE_AUTHORIZED=NO
P2_T23_STATUS=AUDITED_DESIGNED_READY_FOR_IMPLEMENTATION
T23_RECOMMENDED_ARCHITECTURE=CLIENT_INTERPOLATION_ONLY
T23_BATCHING_REQUIRED=NO
PUSH_TARGET=origin/testing-codex
```

No se implementó T23 ni se ejecutó deploy manual. Reporte:
`codex-reports/P2_T23_A0_TRAJECTORY_BATCHING_SMOOTH_PLAYBACK_AUDIT_DESIGN.md`.

## P2-T02-R6 — final physical evidence reconciliation + closeout (2026-09-13)

```text
GIT_ACTION=2 commits documentales + 2 pushes a origin/testing-codex
BASELINE_HEAD=38eb7d4d8af1ec5dd8f0a7b0f1c73f52c9e01677
ORIGIN_TESTING_BEFORE=38eb7d4d8af1ec5dd8f0a7b0f1c73f52c9e01677
P2_T02_R6_CLOSEOUT_COMMIT=f5e5afcce0f4f2a28725a8b0386d0c584c9e987b
P2_T02_R6_BOOKKEEPING_COMMIT=THIS_FINAL_DOCUMENTATION_COMMIT
ORIGIN_MAIN=ff4cc2f875dbf67f7bdfc0229104d8c3c6c08763
FILESET=8 archivos documentales (1 reporte nuevo + 7 autoridades)
PRODUCT_FILES_CHANGED=0
TEST_FILES_CHANGED=0
PRISMA_FILES_CHANGED=0
MIGRATION_FILES_CHANGED=0
FUNCTIONAL_TREE_CHANGED=NO
DATABASE_CHANGED=NO
RAILWAY_MUTATION=NO
PRODUCTION_TOUCHED=NO
PUBLIC_RELEASE_AUTHORIZED=NO
P2_T02_STATUS=CLOSED_TESTING_CERTIFIED
P2_T02_RELEASE_ELIGIBLE=SI
REPORT=codex-reports/P2_T02_R6_FINAL_PHYSICAL_EVIDENCE_RECONCILIATION.md
PUSH_TARGET=origin/testing-codex
```

La tarea fue documentation-only. No se ejecutaron deploys, migraciones,
Production, T23, T24 ni T54. `git diff --check` se verificó antes del commit.

## P2-POST-T46-R1 — documentation-only backlog reconciliation (2026-09-11)

```text
CURRENT_MAIN_SHA=ff4cc2f875dbf67f7bdfc0229104d8c3c6c08763
CURRENT_T46_STABLE_TAG=p2-t46-stable-2026-09-11
CURRENT_T46_STABLE_TAG_PEELED_COMMIT=ff4cc2f875dbf67f7bdfc0229104d8c3c6c08763
P2_T46_STATUS=CLOSED_PRODUCTION
PRODUCTION_DEPLOYMENT_ID=f700ca0f-64e1-4bd1-a027-b14284523de9
PRODUCTION_DEPLOYMENT_COMMIT=ff4cc2f875dbf67f7bdfc0229104d8c3c6c08763
PRODUCTION_MIGRATION=20260910120000_p2_t46_account_payment_authority
PRODUCTION_TOUCHED=NO
FUNCTIONAL_TREE_CHANGED=NO
DOC_RECONCILIATION_COMMIT=PENDING
DOC_PUSH_TARGET=testing-codex
```

No se modificó `main`, el tag Production ni Railway Production. Esta entrada
registra el checkpoint ya existente; no describe un deploy nuevo.

## P2-T46 — audit stop gate — 2026-09-10

```text
BASELINE_TESTING=bb228ee43c89073a4355e6a012bb9aeaf3669dcb
BASELINE_MAIN=946f8c2404df8be6a1e7252f3d7d2ba520d337f8
GIT_ACTION=ninguna
PRODUCT_CODE_CHANGED=NO
TEST_CODE_CHANGED=NO
DATABASE_CHANGED=NO
COMMIT_CREATED=NO
PUSH_PERFORMED=NO
DEPLOY_PERFORMED=NO
PRODUCTION_TOUCHED=NO
P2_T46_STATUS=STOPPED_AUDIT_GATE_WAITING_FOR_APPROVAL
REPORT=codex-reports/P2_T46_TABLE_ACCOUNT_TICKET_HISTORY_CANONICAL_DETAIL.md
```


## P2-T48-R2 — promoción curada exacta a Production + checkpoint — 2026-09-10

```text
SOURCE_T48_SHA=bb228ee43c89073a4355e6a012bb9aeaf3669dcb
RELEASE_BRANCH=release/p2-t48-curated
RELEASE_BASE_SHA=46a1d55634e8bd848e160302cdb64a32be241c89
RELEASE_T48_SHA=946f8c2404df8be6a1e7252f3d7d2ba520d337f8
FILESET=4 (2 product + 2 test)
PROMOTION_STRATEGY=DIRECT_CHERRY_PICK
T02_FILES_IN_RELEASE_DIFF=0
T02_HUNKS_IN_RELEASE_DIFF=0
UNAUTHORIZED_POST_T48_DIFF=0
MAIN_PROMOTION=46a1d55..946f8c2 FAST_FORWARD_NO_FORCE
PRODUCTION_DEPLOYMENT_ID=96ef5efc-4678-40cd-9a96-966c839201f1
PRODUCTION_DEPLOYMENT_STATUS=SUCCESS
PRODUCTION_DEPLOYMENT_COMMIT_MATCH=SI
PRODUCTION_INSTANCE=RUNNING
PRODUCTION_LOGS=CLEAN (No pending migrations to apply; Next Ready)
PRODUCTION_HTTP_SMOKE=GET / => 307; protected salon panel without session => 401
POST_T48_STABLE_TAG=p2-t48-stable-2026-09-10
POST_T48_STABLE_TAG_SHA=946f8c2404df8be6a1e7252f3d7d2ba520d337f8
P2_T48_STATUS=CLOSED_PRODUCTION
PRODUCTION_TOUCHED=SI (sólo promoción exacta T48)
```

No se promovió `testing-codex` completo; sus cambios T02 quedaron fuera del
release curado.

## P2-T48-R1 — cierre físico y registro de findings — 2026-09-10

```text
GIT_ACTION=ninguna
PRODUCT_CODE_CHANGED=NO
TEST_CODE_CHANGED=NO
DATABASE_CHANGED=NO
COMMIT_CREATED=NO
PUSH_PERFORMED=NO
DEPLOY_PERFORMED=NO
RAILWAY_MUTATION=NO
PRODUCTION_TOUCHED=NO
P2_T48_STATUS=CLOSED_TESTING_CERTIFIED
P2_T48_OPERATOR_CERTIFICATION=PASS_CASE_A_CASE_B_CASE_C
P2_T48_RELEASE_ELIGIBLE=SI
P2_T48_IMPLEMENTATION_COMMIT=bb228ee43c89073a4355e6a012bb9aeaf3669dcb
P2_T48_TESTING_DEPLOYMENT=d5497cb8-34a0-4835-b2f8-4c117c23a325_SUCCESS_RUNNING_EXACT_COMMIT
NEW_FINDINGS=2_OPEN
NEGOCIO_OCCUPATION_REFRESH_TARGET_TASK=TO_BE_RECONCILED
PREVIOUS_OCCUPATION_OPEN_ORDERS_PROVISIONAL_TARGET=P2-T46
```

Esta entrada sólo registra evidencia física del operador y reconciliación
documental. No modifica el commit ni repite el deploy de T48.

## P2-T48 — Salon Personal occupation state parity — 2026-09-10

```text
GIT_ACTION=1 commit + 1 push a origin/testing-codex
BASELINE_TESTING=fb3e584259cb2c57605c783543c7fdb1dc845454
BASELINE_MAIN=46a1d55634e8bd848e160302cdb64a32be241c89
COMMIT_SHA=bb228ee43c89073a4355e6a012bb9aeaf3669dcb
COMMIT_PARENT=fb3e584259cb2c57605c783543c7fdb1dc845454
COMMIT_MESSAGE=fix: align salon personal occupation state
FILESET=4 archivos (2 producto + 2 test, todos T48)
PUSH=origin/testing-codex: fb3e584..bb228ee
TESTING_DEPLOYMENT_ID=d5497cb8-34a0-4835-b2f8-4c117c23a325
TESTING_DEPLOYMENT_STATUS=SUCCESS
TESTING_DEPLOYMENT_COMMIT_MATCH=SI
TESTING_INSTANCE=RUNNING
TESTING_LOGS=CLEAN (No pending migrations to apply; Next Ready)
SMOKE=GET / => 200; GET protected salon panel without session => 401
FOCAL_TESTS=13 PASS, 0 FAIL
REGRESSION_TESTS=51 PASS, 0 FAIL
TYPECHECK_AFTER=31 / NEW_TYPECHECK_ERRORS=0 / BUILD=PASS
PRODUCTION_TOUCHED=NO
P2_T42_STATUS=CLOSED_PRODUCTION
P2_T02_STATUS=WAITING_FOR_ADDITIONAL_PHYSICAL_EVIDENCE
P2_T48_STATUS=IMPLEMENTED_TESTED_DEPLOYED_TESTING_WAITING_OPERATOR
```

El primer push directo fue rechazado por non-fast-forward; se preservó la
punta remota y se aplicó T48 encima sin force push. `origin/main` y el tag
estable de T42 no cambiaron.

## P2-T02-B4-R3 — iOS return-from-Google-Maps route recovery — 2026-09-10 (1 commit, push testing-codex, deploy TESTING SUCCESS — Production sin tocar)

```text
GIT_ACTION=1 commit + 1 push a origin/testing-codex
COMMIT_SHA=fb3e584259cb2c57605c783543c7fdb1dc845454
COMMIT_PARENT=0c362895656d389de73fd0dd94a124fe3aac8dd1
COMMIT_MESSAGE=fix: recover delivery route after app resume
FILESET=5 archivos (3 producto + 2 test, todos R3)
PUSH=origin/testing-codex: 0c36289..fb3e584
TESTING_DEPLOYMENT_STATUS=SUCCESS
TESTING_DEPLOYMENT_ID=b54f0214-69a0-4e93-8589-fc2f37054301
TESTING_DEPLOYMENT_COMMIT_MATCH=SI
TESTING_INSTANCE=RUNNING
TESTING_LOGS=CLEAN (No pending migrations to apply; Next Ready)
SMOKE=GET /repartidor -> 200
TYPECHECK_RAW=31 / NEW_TYPECHECK_ERRORS=0 / FOCAL_TESTS=29 PASS, 0 FAIL / BUILD=PASS
PRODUCTION_CODE_CHANGED=NO / PRODUCTION_DEPLOYMENT=bb17c7dd1eb9b8f4cb94d03de834019baf182987, sin cambios
P2_T02_B4_R3_STATUS=WAITING_FOR_OPERATOR_IOS_PHYSICAL_RETEST
```

## P2-T02-B3-PWA-BEST-EFFORT-BACKGROUND-DELIVERY-TRACKING — 2026-09-10 (1 commit, push a testing-codex, deploy TESTING SUCCESS — Production sin tocar, pendiente certificación física Android)

```text
GIT_ACTION=1 commit + 1 push a origin/testing-codex
COMMIT_SHA=6769797ea835f0571e034185439e56530cc7e80a
COMMIT_PARENT=489528ca4ba315cd0873e4b270fcdf0b4e3094cd
COMMIT_MESSAGE=fix: keep delivery tracking active in background
FILESET=11 archivos (5 producto: use-repartidor-tracking.ts, tracking-freshness.ts, delivery-tracking-map.tsx, deliveries-tab.tsx, repartidor-panel.tsx; 6 test: use-repartidor-tracking.test.ts, tracking-freshness.test.ts, repartidor-tracking-static-contract.test.ts [reescrito], tracking-consumer-static-contract.test.ts [1 aserción corregida], delivery-tracking-map-stale-contract.test.ts [nuevo], deliveries-tab.test.tsx)
PUSH=origin/testing-codex: 489528c..6769797
TESTING_DEPLOYMENT_STATUS=SUCCESS ambos servicios relevantes (DeliGO Copy 564da9d5-4498-48e5-aba7-44f04fbb8a87 + chat en vivo b945a971-ddd1-4ca0-a54f-bd6dd5924a09), commit exacto verificado en ambos, "No pending migrations to apply"
SMOKE=GET /repartidor -> 200, GET / -> 307 (redirect esperado a /cliente/), GET /api/pedidos/[id]/tracking (id inexistente) -> 401 (esperado) — ningún POST mutante ejecutado contra TESTING
PRODUCTION_CODE_CHANGED=NO / PRODUCTION_DEPLOYMENT=bb17c7dd1eb9b8f4cb94d03de834019baf182987, sin cambios (verificado antes y después)
P2_T02_B3_STATUS=WAITING_FOR_OPERATOR_ANDROID_CERTIFICATION
```

## P2-T35-T36-PROMOTE-TO-MAIN-AND-PRODUCTION — 2026-09-10 (checkpoint Production: main avanzado de 8011ee3 a 773664f, tag creado, ambos servicios relevantes SUCCESS primer intento)

```text
GIT_ACTION=1 commit snapshot (git commit-tree) + 1 push por SHA exacto a origin/main (fast-forward, sin force) + 1 tag anotado
SOURCE_HEAD=testing-codex@ea9edbc2ee47027820480a7fc5887eddc6e1f719 (sin drift) / BASELINE_ORIGIN_MAIN=8011ee3716c93e62b4a85ce82e3a9646ac5302a5 (sin drift)
DELTA=23 archivos exactos (3 test-only T35: ios-standalone-degraded-viewport-dock-fallback-r8/final-visual-fix-r4/post-keyboard-nav-occlusion-r6 static-contract; 20 T36: sw.js + 5 manifests modificados, pwa-role-icon-contract.test.ts + sw-push-role-icon-routing.test.ts modificados, sw-icon-cache-bypass-static-contract.test.ts nuevo, 11 assets binarios nuevos) — auditado vía diff de árbol completo; 0 UNRELATED/UNKNOWN, 0 archivos legacy de empleado/mozo/salon
ACLARACION_FISICA=corregida redacción ambigua del reporte de cierre T36 ("confirma en producción real") — PHYSICAL_TEST_ENVIRONMENT=REAL_ANDROID_DEVICE_AGAINST_CERTIFIED_TESTING_BUILD, nunca Production
RELEASE_METHOD=git commit-tree, tree=testing-codex@ea9edbc (=HEAD^{tree}, verificado byte-igual 164b8f0a26ece3c124b9845f57e6e6be65b372e5), parent=origin/main@8011ee3
PROMOTION_TESTS=T35 242 pass+0 fail (batería completa 16 archivos) + T36 focal 46 pass+0 fail (recontado fresco, corrige 47 impreciso del reporte T36 original) + regresión push/SW/PWA 36 pass+0 fail (combinado 82, sin duplicar) — 0 fallas nuevas
ASSETS_VERIFICADOS=11 binarios T36 (badge-deligo-monochrome-96x96.png + 10 icon-{rol}-maskable-{192,512}x{192,512}.png) confirmados byte-idénticos (mismo SHA256/tamaño) contra P2_T36_PWA_BRANDING_HYGIENE.md §13 — ningún asset regenerado
QUALITY=TYPECHECK_RAW=24 (idéntico baseline), ESLINT_PASS=SI, DIFF_CHECK_PASS=SI, BUILD_PASS=SI, SECRET_LEAK_IN_RELEASE_DIFF=NO
MIGRATIONS=PRISMA_SCHEMA_CHANGED=NO, "No pending migrations to apply" confirmado en logs reales de Production (30 migrations found, 0 aplicadas)
RELEASE_COMMIT_SHA=773664f8da80b2143cfd1443ed0467ace6c45a34 (parent 8011ee3716c93e62b4a85ce82e3a9646ac5302a5)
PUSH_MAIN=SI (fast-forward, sin force) / origin/testing-codex sin cambios (ea9edbc)
PRODUCTION_DEPLOY=SUCCESS ambos servicios relevantes (DeliGO deploymentId 2efb4f05-3720-46ea-8ef5-56a86aa154a0 + chat en vivo), PRIMER intento, commit exacto verificado en ambos / migrations aplicadas=0
SMOKE=11 rutas/assets todos 200/307 normal contra https://deligo.ar real (/, 5 manifests, sw.js, badge, 3 maskable icons) — CACHE_NAME=deligo-v16 y DELIGO_BADGE confirmados en el sw.js servido, Content-Length byte-exacto en badge (1708B) e icon-cliente-maskable-512 (148304B) — sin mutaciones
TAG=p2-t35-t36-stable-2026-09-10 -> 773664f, creado y pusheado sólo tras confirmar deploy SUCCESS + commit match + smoke PASS (fecha real del día de la promoción)
P2_T35_STATUS=CLOSED_PRODUCTION_CHECKPOINTED (era CLOSED_TESTING_CERTIFIED) / P2_T36_STATUS=CLOSED_PRODUCTION_CHECKPOINTED (era CLOSED_TESTING_CERTIFIED) / P2_T35_PLUS_P2_T36_RELEASE_STATUS=CLOSED_PRODUCTION_CHECKPOINTED
P2_T52_STATUS=READY_FUTURE (preservado, no cerrado — identidad separada de Mozo pendiente de consolidación, no bloqueó este checkpoint)
DELIGO_PUBLIC_LAUNCH_STATUS=NOT_PUBLISHED (sin cambios) / PUBLIC_RELEASE_AUTHORIZED=NO
NEXT_FUNCTIONAL_TASK=P2-T41 (Terminal Read-Only Action Authorization, P0) — no iniciada
```

## P2-T36-PWA-BRANDING-HYGIENE — 2026-09-09 (1 commit, push a testing-codex, deploy TESTING SUCCESS ambos servicios — Production sin tocar, pendiente certificación física Android — PROMOVIDO A PRODUCTION ARRIBA)

```text
GIT_ACTION=1 commit + 1 push a origin/testing-codex
T36_COMMIT_SHA=ea9edbc2ee47027820480a7fc5887eddc6e1f719
T36_COMMIT_PARENT=227ea27ffed2ffce21717002f69207b7038262c8
T36_COMMIT_MESSAGE=fix: harden pwa branding assets
FILESET=20 archivos (6 producto modificados: 5 manifests + sw.js; 11 producto nuevos: 10 maskable + 1 badge; 3 test: 2 modificados + 1 nuevo)
PUSH=origin/testing-codex: 227ea27..ea9edbc
TESTING_DEPLOYMENT_STATUS=SUCCESS ambos servicios (DeliGO Copy + chat en vivo), commit exacto, primer intento, "No pending migrations to apply"
SMOKE=manifests (5) + sw.js + assets nuevos (maskable x2 + badge) verificados 200, Content-Length byte-exacto, CACHE_NAME=deligo-v16 y maskable src correctos en el body servido
PRODUCTION_CODE_CHANGED=NO / PRODUCTION_DEPLOYMENT=8011ee3716c93e62b4a85ce82e3a9646ac5302a5, sin cambios (verificado antes y después)
```

## P2-T30-T32-PROMOTE-TO-MAIN-AND-PRODUCTION — 2026-09-09 (checkpoint Production: main avanzado de 44af4ec a 8011ee3, tag creado, ambos servicios relevantes SUCCESS primer intento)

```text
GIT_ACTION=1 commit snapshot (git commit-tree) + 1 push por SHA exacto a origin/main (fast-forward, sin force) + 1 tag anotado
SOURCE_HEAD=testing-codex@2fb603bf4aa4b2c993b0a75078f29a259e036aca (sin drift) / BASELINE_ORIGIN_MAIN=44af4ecedd245977f0a50eeeb5bb5b292519c370 (sin drift)
DELTA=8 archivos exactos (1 test-only T30: superadmin-auth.test.ts; 7 T32: n/[slug]/page.tsx, client-profile-panel.tsx modificados + address-form.tsx, address-map-picker.tsx, client-address-modal.tsx, address-form.test.tsx, client-address-unification-static-contract.test.ts nuevos) — auditado vía diff de árbol completo, no por nombre de commit; 0 UNRELATED/UNKNOWN
RELEASE_METHOD=git commit-tree, tree=testing-codex@2fb603b (=HEAD^{tree}, verificado byte-igual 1a70ae99eb587986d99d2535af8ab4ff9a4f0357), parent=origin/main@44af4ec
PROMOTION_TESTS=T30 48 pass+4 skip+0 fail (DB TESTING real) + T32 focal 26 pass+0 fail + T32 regresión vecinos 42 pass+0 fail — 116 tests re-ejecutados sobre el source exacto, 0 fallas nuevas
QUALITY=TYPECHECK_RAW=24 (idéntico baseline), ESLINT_PASS=SI, DIFF_CHECK_PASS=SI, BUILD_PASS=SI, SECRET_LEAK_IN_RELEASE_DIFF=NO
MIGRATIONS=PRISMA_SCHEMA_CHANGED=NO, "No pending migrations to apply" confirmado en logs reales de Production (30 migrations found, 0 aplicadas)
RELEASE_COMMIT_SHA=8011ee3716c93e62b4a85ce82e3a9646ac5302a5 (parent 44af4ecedd245977f0a50eeeb5bb5b292519c370)
PUSH_MAIN=SI (fast-forward, sin force) / origin/testing-codex sin cambios (2fb603b)
PRODUCTION_DEPLOY=SUCCESS ambos servicios relevantes (DeliGO serviceId dd6b45fc-0d3d-4c38-86a6-cbb04a0025c9 + chat en vivo), PRIMER intento, commit exacto verificado en ambos / migrations aplicadas=0
SMOKE=8 rutas todas 200 contra https://deligo.ar real (/, /cliente, /negocio, /repartidor, /operaciones, /manifest-cliente.json, /manifest-negocio.json, /sw.js) — sin mutaciones, manifest-cliente.json body verificado (start_url=/cliente, sin iosDebug)
TAG=p2-t30-t32-stable-2026-09-09 -> 8011ee3, creado y pusheado sólo tras confirmar deploy SUCCESS + commit match + smoke PASS
P2_T30_STATUS=CLOSED_PRODUCTION_CHECKPOINTED (era CLOSED_TESTING_CERTIFIED) / P2_T32_STATUS=CLOSED_PRODUCTION_CHECKPOINTED (era CLOSED_TESTING_CERTIFIED) / P2_T30_PLUS_P2_T32_RELEASE_STATUS=CLOSED_PRODUCTION_CHECKPOINTED
DELIGO_PUBLIC_LAUNCH_STATUS=NOT_PUBLISHED (sin cambios) / PUBLIC_RELEASE_AUTHORIZED=NO
NEXT_RECOMMENDED_ACTION=recomendación solamente (no iniciada): P2-T35 (iOS/PWA Static-Contract Hygiene, 100% software) o P2-T34 (Android Session Isolation) si el operador prioriza Android — Operaciones/Salón sigue PENDING_OPERATOR_FINDINGS
```

## P2-T32-CLIENT-ADDRESS-UX-UNIFICATION-AND-PROFILE-DEEPLINK — 2026-09-09 (1 commit, push a testing-codex, deploy TESTING SUCCESS ambos servicios — Production sin tocar, pendiente certificación física — PROMOVIDO A PRODUCTION ARRIBA)

```text
GIT_ACTION=1 commit + 1 push a origin/testing-codex
T32_COMMIT_SHA=2fb603bf4aa4b2c993b0a75078f29a259e036aca
T32_COMMIT_PARENT=2fff459b36ea459a9cb6603daf746c571562449d
T32_COMMIT_MESSAGE=fix: unify client address creation flows
FILESET=7 archivos (2 producto modificados: n/[slug]/page.tsx, client-profile-panel.tsx; 3 producto nuevos: address-form.tsx, address-map-picker.tsx, client-address-modal.tsx; 2 test nuevos: address-form.test.tsx, client-address-unification-static-contract.test.ts)
PUSH=origin/testing-codex: 2fff459..2fb603b
TESTING_DEPLOYMENT_STATUS=SUCCESS ambos servicios (DeliGO Copy + chat en vivo), commit exacto, primer intento, sin migrations pendientes
SMOKE=8/8 rutas 200 (/, /cliente, /negocio, /repartidor, /operaciones, manifest-cliente.json, sw.js)
PRODUCTION_CODE_CHANGED=NO / PRODUCTION_DEPLOYMENT=44af4ecedd245977f0a50eeeb5bb5b292519c370, sin cambios (verificado antes y después)
```

Reemplazó el modal de checkout divergente (`LocationPickerModal`, sin
alias, sin persistencia real) por una autoridad compartida de
formulario/mapa reutilizada también por Perfil, y agregó un deep-link
determinista a "Mis Direcciones". `P2_T32_STATUS` queda
`WAITING_FOR_OPERATOR_PHYSICAL_CERTIFICATION` — cambio user-visible,
pendiente certificación física. Ver
`P2_T32_CLIENT_ADDRESS_UX_UNIFICATION_AND_PROFILE_DEEPLINK.md`.

## P2-T30-SUPERADMIN-AUTH-TEST-FIXTURE-HYGIENE — 2026-09-09 (1 commit test-only, push a testing-codex — sin deploy, no requerido)

```text
GIT_ACTION=1 commit + 1 push a origin/testing-codex (sin deploy)
T30_COMMIT_SHA=2fff459b36ea459a9cb6603daf746c571562449d
T30_COMMIT_PARENT=a5109b0930ef975b0220b6cfbcb0698b32d8cf32
T30_COMMIT_MESSAGE=test: isolate superadmin auth fixtures
FILESET=1 archivo (test-only): src/lib/superadmin-auth.test.ts
PUSH=origin/testing-codex: a5109b0..2fff459
TESTING_DEPLOY_REQUIRED=NO (sin código de producto modificado) / no se disparó ningún redeploy
PRODUCTION_CODE_CHANGED=NO / PRODUCTION_DEPLOYMENT=44af4ecedd245977f0a50eeeb5bb5b292519c370, sin cambios
```

Corrigió el aislamiento de fixtures de `superadmin-auth.test.ts`
(F-PRE-T29-03) — cero cambios de código de producto, cero necesidad de
deploy. Ver `P2_T30_SUPERADMIN_AUTH_TEST_FIXTURE_HYGIENE.md`.

## P2-T29D-T29E-PROMOTE-TO-MAIN-AND-PRODUCTION — 2026-09-09 (release snapshot curado — main/Production avanzados a `44af4ec`, tag `p2-t29-stable-2026-09-09` creado, ambos servicios SUCCESS en el primer intento — epic P2-T29 completo checkpointed)

```text
GIT_ACTION=1 commit snapshot (git commit-tree) + 1 push a origin/main + 1 tag anotado
RELEASE_COMMIT_SHA=44af4ecedd245977f0a50eeeb5bb5b292519c370
RELEASE_COMMIT_PARENT=7a3a1dcbfa89bd63c96471290e936b979d74c5ce
RELEASE_COMMIT_MESSAGE=release: promote certified p2-t29 final checkpoint
SOURCE=testing-codex@a5109b0930ef975b0220b6cfbcb0698b32d8cf32 (BYTE_TREE_EQUIVALENT=SI)
FILESET=3 archivos (residual completo de T29D — order-transition-t29b-flow.test.ts, negocio/pedidos/[id]/estado/route.ts, push.ts) / T29E sin código propio
PUSH=origin/main: 7a3a1dc..44af4ec (fast-forward, sin force) / origin/testing-codex sin cambios (a5109b0)
PRODUCTION_DEPLOYMENT_STATUS=SUCCESS ambos servicios (DeliGO + chat en vivo), PRIMER intento, sin hiccup / COMMIT=44af4ec (match exacto en ambos) / "No pending migrations to apply" (30 migrations found, 0 aplicadas)
SMOKE=GET /, /cliente, /negocio, /repartidor, /operaciones, /manifest-cliente.json, /manifest-negocio.json, /sw.js -> todos 200, contra el dominio real https://deligo.ar
TAG=p2-t29-stable-2026-09-09 -> 44af4ec (creado y pusheado tras confirmar SUCCESS+smoke+match)
```

Quinta promoción curada del epic P2-T29 (tras T29A solo, y
T29B+T29C). Diff auditado: exactamente el residual de T29D (3
archivos), T29E confirmado sin ningún archivo de código propio. 163
tests focales, 0 fallas. Push fast-forward a `main`, Production
(DeliGO + chat en vivo) SUCCESS de inmediato en el commit exacto para
ambos servicios, sin ningún hiccup. Nota de proceso: el CLI de Railway
local estaba linkeado por defecto al entorno TESTING — se detectó al
intentar obtener el dominio de Production y se corrigió usando `-e
production`/`-s` explícitos en todos los comandos de verificación
posteriores contra Production, para no verificar accidentalmente el
entorno equivocado. `P2_T29_STATUS` (epic completo A-E) avanza a
`CLOSED_PRODUCTION_CHECKPOINTED`. Ver
`P2_T29D_T29E_PROMOTE_TO_MAIN_AND_PRODUCTION.md`.

## P2-T29D-RESIDUAL-CLIENT-NOTIFICATIONS-TIMELINE-AUDIT-AND-IMPLEMENTATION — 2026-09-09 (1 commit, push a testing-codex, deploy TESTING SUCCESS — Production sin tocar, pendiente certificación física, cambio user-visible)

```text
GIT_ACTION=1 commit + 1 push a origin/testing-codex
T29D_COMMIT_SHA=a5109b0930ef975b0220b6cfbcb0698b32d8cf32
T29D_COMMIT_PARENT=0c2300827ea09d149253b84bc43fa5bda6db29f2
T29D_COMMIT_MESSAGE=feat: complete residual client order notifications
FILESET=3 archivos (2 producto: push.ts, negocio/pedidos/[id]/estado/route.ts; 1 test: order-transition-t29b-flow.test.ts, 1 actualizado + 4 nuevos)
PUSH=origin/testing-codex: 0c23008..a5109b0
TESTING_DEPLOYMENT_STATUS=SUCCESS (servicio "DeliGO Copy", BUILDING->DEPLOYING->SUCCESS, 127s) / COMMIT=a5109b0 (match exacto) / boot limpio, "No pending migrations to apply"
TESTING_CHAT_SERVICE_REDEPLOY=SUCCESS (autodisparado por el mismo push, mismo commit)
SMOKE=GET /, /cliente, /negocio, /repartidor, /operaciones -> todos 200 (/ -> 307 esperado)
PRODUCTION_CODE_CHANGED=NO / PRODUCTION_DEPLOYMENT=7a3a1dcbfa89bd63c96471290e936b979d74c5ce, sin cambios (verificado antes y después)
```

Implementó el único residual real de P2-T29D (identificado por
auditoría completa contra el diseño original): notificación Cliente
para `recibido→aceptado` (`"${negocio} aceptó tu pedido"`, copy
decidido explícitamente por el operador tras presentarle opciones, no
inventado). Fileset mínimo (3 archivos). 134+33+5 tests, 0 fallas
nuevas. `P2_T29D_STATUS` sigue `WAITING_FOR_OPERATOR_PHYSICAL_
CERTIFICATION` — cambio user-visible, pendiente certificación física.
Ver `P2_T29D_RESIDUAL_CLIENT_NOTIFICATIONS_TIMELINE_AUDIT_AND_
IMPLEMENTATION.md`.

## P2-T29B-T29C-PROMOTE-TO-MAIN-AND-PRODUCTION — 2026-09-09 (release snapshot curado — main/Production avanzados a `7a3a1dc`, tag creado, ambos servicios SUCCESS en el primer intento)

```text
GIT_ACTION=1 release commit vía git commit-tree (7a3a1dcbfa89bd63c96471290e936b979d74c5ce, tree=testing-codex@0c2300827ea09d149253b84bc43fa5bda6db29f2, parent=origin/main@c45fd5ec8cd771d68020f37d892be31d62fb54c5) + 1 push por SHA a origin/main (fast-forward, sin force) + 1 tag anotado pusheado
RELEASE_COMMIT_SHA=7a3a1dcbfa89bd63c96471290e936b979d74c5ce
MAIN_PUSH=c45fd5ec8cd771d68020f37d892be31d62fb54c5..7a3a1dcbfa89bd63c96471290e936b979d74c5ce
PRODUCTION_DELIGO_DEPLOYMENT_ID=a5a7ffd0-c38e-4c27-a967-94128e5f70e1 / STATUS=SUCCESS / COMMIT=7a3a1dc (match exacto, primer intento) / 0 migrations pendientes
PRODUCTION_CHAT_EN_VIVO_DEPLOYMENT_ID=3794366d-7a62-47e7-8c3c-3bb37715610c / STATUS=SUCCESS (primer intento — sin el hiccup transitorio que P2-T29A tuvo, sin redeploy manual necesario)
CHAT_SERVICE_LIVE_OUTAGE=NO
TAG=p2-t29b-t29c-stable-2026-09-09, target=7a3a1dcbfa89bd63c96471290e936b979d74c5ce, creado y pusheado tras SUCCESS+smoke en ambos servicios
TESTING_CODEX_UNCHANGED=SI (0c2300827ea09d149253b84bc43fa5bda6db29f2)
```

Promovió el bloque certificado P2-T29B + P2-T29B-R1 + P2-T29C (22
archivos, byte-equivalentes al source, auditados uno por uno) de
`testing-codex` a `main`/Production. 0 migrations. Batería focal de 181
tests, 0 fallas nuevas (1 fallo no-determinístico de infraestructura de
test compartida, ajeno al diff promovido, reproducido y descartado).
Smoke HTTP + semántico PASS. `main`/Production coinciden exactamente.
Ver `P2_T29B_T29C_PROMOTE_TO_MAIN_AND_PRODUCTION.md`.

## P2-T29C-REPARTIDOR-WAITING-DRIVER-ACCEPTANCE-AND-CONCURRENCY — 2026-09-09 (1 commit, push a testing-codex, deploy TESTING SUCCESS — Production sin tocar, pendiente certificación física con 2 repartidores)

```text
GIT_ACTION=1 commit + 1 push a origin/testing-codex
T29C_COMMIT_SHA=0c2300827ea09d149253b84bc43fa5bda6db29f2
T29C_COMMIT_PARENT=155b4c4f0ce6426bea429f9aa400061e8a1e5455
T29C_COMMIT_MESSAGE=feat: move delivery acceptance to waiting driver state
FILESET=10 archivos (5 producto: order-transitions.ts, repartidor/pedidos/route.ts, repartidor/pedidos/[id]/aceptar/route.ts, repartidor/pedidos/auto-cancel/route.ts, negocio/pedidos/[id]/estado/route.ts; 5 test: 1 modificado + 4 nuevos)
PUSH=origin/testing-codex: 155b4c4..0c23008
TESTING_DEPLOYMENT_ID=22c337f9-773f-4478-8587-ee97cc626a26 (DeliGO Copy) / STATUS=SUCCESS (BUILDING->DEPLOYING->SUCCESS, 138s) / COMMIT=0c23008 (match exacto) / boot limpio, "No pending migrations to apply"
TESTING_CHAT_SERVICE_REDEPLOY=SUCCESS (autodisparado por el mismo push, mismo commit)
SMOKE=GET /repartidor, /negocio, /cliente, /operaciones -> todos 200
PRODUCTION_CODE_CHANGED=NO / PRODUCTION_DEPLOYMENT=c45fd5ec8cd771d68020f37d892be31d62fb54c5, sin cambios (verificado antes y después)
```

Repartidor pasa a consumir `esperando_repartidor` en vez del
`en_camino`+`repartidorId=null` legacy. GAP CRÍTICO cerrado: 2 tests de
concurrencia real (dos repartidores, `Promise.all`, DB real de TESTING)
prueban single-winner. 142 tests reverificados sin cambios + ~90 tests
nuevos/extendidos, 0 fallas nuevas. `P2_T29C_STATUS` sigue
`WAITING_FOR_OPERATOR_PHYSICAL_CERTIFICATION` — pendiente certificación
física con 2 repartidores reales. Ver
`P2_T29C_REPARTIDOR_WAITING_DRIVER_ACCEPTANCE_AND_CONCURRENCY.md`.

## P2-T29B-R1-CLIENT-TIMELINE-CONTINUITY-WAITING-DRIVER-NOTIFICATION — 2026-09-09 (1 commit, push a testing-codex, deploy TESTING SUCCESS — Production sin tocar, pendiente certificación física de T29B)

```text
GIT_ACTION=1 commit + 1 push a origin/testing-codex
T29B_R1_COMMIT_SHA=155b4c4f0ce6426bea429f9aa400061e8a1e5455
T29B_R1_COMMIT_PARENT=3d9f3b32f9359a4cdd0385f13bf5c4621d6d16ce
T29B_R1_COMMIT_MESSAGE=fix: keep client timeline active through t29b states
FILESET=5 archivos (3 producto: client-orders-panel.tsx, push.ts, negocio/pedidos/[id]/estado/route.ts; 2 test: order-transition-t29b-flow.test.ts + client-timeline-t29b-r1.test.ts nuevo)
PUSH=origin/testing-codex: 3d9f3b3..155b4c4
TESTING_DEPLOYMENT_ID=22c337f9-773f-4478-8587-ee97cc626a26 (DeliGO Copy) / STATUS=SUCCESS (BUILDING->DEPLOYING->SUCCESS, 36s) / COMMIT=155b4c4 (match exacto) / boot limpio, "No pending migrations to apply"
TESTING_CHAT_SERVICE_REDEPLOY=SUCCESS (autodisparado por el mismo push, mismo commit)
SMOKE=GET / → 307 a /cliente/ (redirect esperado, no error)
PRODUCTION_CODE_CHANGED=NO / PRODUCTION_DEPLOYMENT=c45fd5ec8cd771d68020f37d892be31d62fb54c5, sin cambios (verificado antes y después)
```

Corrección focal descubierta durante la certificación física de
P2-T29B (feedback del operador, ANTES de cerrarla): timeline de
Cliente se apagaba en `aceptado`/`esperando_repartidor`; se agregó
además notificación dedicada "Buscando delivery" para
`preparando -> esperando_repartidor` real de domicilio. 142 tests
(13 nuevos + 129 reverificados), 0 fallas nuevas, build/lint/typecheck
limpios. `P2_T29B_STATUS` sigue `WAITING_FOR_OPERATOR_PHYSICAL_
CERTIFICATION` — este fix es prerequisito de esa certificación, no la
reemplaza. Ver
`P2_T29B_R1_CLIENT_TIMELINE_AND_WAITING_DRIVER_NOTIFICATION.md`.

## P2-T29B-NEGOCIO-ACCEPTED-PREPARING-WAITING-DRIVER-FLOW — 2026-09-09 (1 commit, push a testing-codex, deploy TESTING SUCCESS — Production sin tocar, pendiente certificación física)

```text
GIT_ACTION=1 commit + 1 push a origin/testing-codex
T29B_COMMIT_SHA=3d9f3b32f9359a4cdd0385f13bf5c4621d6d16ce
T29B_COMMIT_PARENT=4b199540c78ebe0a010c699f6fc2e63b43d162a0
T29B_COMMIT_MESSAGE=feat: add negocio accepted and waiting driver flow
FILESET=13 archivos (9 producto: order-transitions.ts, utils.ts, negocio/pedidos estado+PUT-mesa, cliente/pedidos [id]+route, orders-tab.tsx, client-orders-panel.tsx, status-badge.tsx; 4 test)
PUSH=origin/testing-codex: 4b19954..3d9f3b3
TESTING_DEPLOYMENT_ID=1c00f674-0882-4785-91b6-2560e275fec0 (DeliGO Copy) / STATUS=SUCCESS / COMMIT=3d9f3b3 (match exacto) / boot limpio, sin migraciones pendientes
TESTING_CHAT_SERVICE_REDEPLOY=SUCCESS (autodisparado por el mismo push)
PRODUCTION_CODE_CHANGED=NO / PRODUCTION_DEPLOYMENT=c45fd5ec8cd771d68020f37d892be31d62fb54c5, sin cambios
```

Implementó y desplegó a TESTING el flujo Negocio de P2-T29B. Verificado
con clicks reales sobre la app local (Negocio sintético, fixtures
borradas después). **No se promueve a Production** — `RELEASE_BATCH=
P2_T29B_PLUS_P2_T29C`, la evaluación de promoción ocurre recién después
de certificar T29C. Ver
`P2_T29B_NEGOCIO_ACCEPTED_PREPARING_WAITING_DRIVER_FLOW.md`.

## P2-T29A-PROMOTE-TO-MAIN-AND-PRODUCTION — 2026-09-09 (checkpoint pequeño y frecuente — main/Production avanzados, tag creado, chat en vivo requirió 1 reintento)

```text
GIT_ACTION=1 release commit vía git commit-tree (c45fd5ec8cd771d68020f37d892be31d62fb54c5, tree=testing-codex@4b199540c78ebe0a010c699f6fc2e63b43d162a0, parent=origin/main@969ea77ab1630b443fbc0e609397d9c45c5d7443) + 1 push fast-forward a origin/main + 1 tag anotado pusheado
RELEASE_COMMIT_SHA=c45fd5ec8cd771d68020f37d892be31d62fb54c5
MAIN_PUSH=969ea77..c45fd5e (fast-forward, sin force)
PRODUCTION_DELIGO_DEPLOYMENT_ID=d8ee0ea0-72a4-4bbd-ad0e-ca3ceb7fdbe6 / STATUS=SUCCESS / COMMIT=c45fd5e (match exacto, primer intento) / 0 migrations pendientes
PRODUCTION_CHAT_EN_VIVO_FIRST_ATTEMPT=11d0464c-787d-4282-86c2-4882ac49c1d6, FAILED (build OK, runtime sin logs, sin causa de código — mini-services/chat-service confirmado sin cambios en el diff)
PRODUCTION_CHAT_EN_VIVO_RETRY=e331bb67-31d6-4d00-a9ff-f0e9214c7d11, SUCCESS (railway redeploy, decisión explícita del operador vía AskUserQuestion, mismo commit exacto)
CHAT_SERVICE_LIVE_OUTAGE=NO (versión anterior 969ea77 sirvió sin interrupción durante todo el intervalo, confirmado con health checks reales 200)
TAG=p2-t29a-stable-2026-09-09, target=c45fd5e, creado y pusheado sólo después de SUCCESS+smoke en ambos servicios
TESTING_CODEX_UNCHANGED=SI (4b199540c78ebe0a010c699f6fc2e63b43d162a0)
```

Checkpoint pequeño y frecuente — primera aplicación de la nueva
política `RELEASE_CADENCE_POLICY=FREQUENT_CERTIFIED_PROMOTIONS`. Único
incidente: un fallo transitorio de plataforma en el servicio de chat
(no relacionado con el código promovido), resuelto con un simple
reintento del mismo commit, sin rollback ni corte de servicio real. Ver
`P2_T29A_PROMOTE_TO_MAIN_AND_PRODUCTION.md`.

## P2-T29A-ORDER-TRANSITION-AUTHORITY-CAS-AND-CONCURRENCY-TESTS — 2026-09-09 (1 commit, push a testing-codex, deploy TESTING SUCCESS — Production sin tocar)

```text
GIT_ACTION=1 commit + 1 push a origin/testing-codex
T29A_COMMIT_SHA=4b199540c78ebe0a010c699f6fc2e63b43d162a0
T29A_COMMIT_PARENT=6c6fc581ad678883f4e9fbcb9dbf8e90ecf63912
T29A_COMMIT_MESSAGE=feat: harden order transition authority with cas
FILESET=10 archivos (5 producto: order-transitions.ts nuevo + 4 endpoints modificados; 5 tests: 1 unit + 4 integración/mockeados nuevos)
PUSH=origin/testing-codex: 6c6fc58..4b19954
TESTING_DEPLOYMENT_ID=e84a22e3-27f5-4863-944e-c559e03976e3 (DeliGO Copy) / STATUS=SUCCESS / COMMIT=4b19954 (match exacto) / boot limpio, sin migraciones pendientes
TESTING_CHAT_SERVICE_REDEPLOY=SUCCESS (autodisparado por el mismo push, sin archivos propios en el diff)
PRODUCTION_CODE_CHANGED=NO / PRODUCTION_DEPLOYMENT=b516194e-83ec-4325-b0c7-8a2fac3b3b53, commit 969ea77, sin cambios
```

Cerró P2-T29A: autoridad de transición compartida + CAS real en las 2
transiciones no-cancelación de Negocio (ambos endpoints, incluida una
cuarta copia de reglas no documentada encontrada durante la
implementación) + 79 tests reales ejecutados, 0 fallas nuevas. Ver
`P2_T29A_ORDER_TRANSITION_AUTHORITY_CAS_AND_CONCURRENCY_TESTS.md`.

## PRE-T29-PROMOTE-CERTIFIED-TESTING-TO-MAIN-AND-PRODUCTION-R2 — 2026-09-08/09 (PROMOCIÓN COMPLETA — main y Production avanzados, tag creado)

```text
GIT_ACTION=1 release commit vía git commit-tree (969ea77ab1630b443fbc0e609397d9c45c5d7443, tree=testing-codex@6c6fc581, parent=origin/main@1de0d3c1) + 1 push fast-forward a origin/main + 1 tag anotado pusheado
RELEASE_COMMIT_SHA=969ea77ab1630b443fbc0e609397d9c45c5d7443
MAIN_PUSH=1de0d3c1..969ea77 (fast-forward, sin force, sin rechazo de branch protection)
PRODUCTION_DEPLOYMENT_ID=b516194e-83ec-4325-b0c7-8a2fac3b3b53 (DeliGO) / STATUS=SUCCESS / COMMIT=969ea77 (match exacto)
PRODUCTION_CHAT_SERVICE_REDEPLOY=SUCCESS (mismo commit, autodisparado)
PRODUCTION_MIGRATIONS_APPLIED=2 (20260901112243_add_legal_acceptance_versioning, 20260901130000_add_email_verification_expiry) — sin error
PRODUCTION_SMOKE=GET /, /cliente, /negocio, /repartidor sanos; manifest Cliente start_url=/cliente sin iosDebug; sw.js CACHE_NAME=deligo-v15; logs sin error
TAG=pre-t29-stable-2026-09-08, target=969ea77, creado y pusheado sólo después de SUCCESS+smoke
TESTING_CODEX_UNCHANGED=SI (6c6fc581ad678883f4e9fbcb9dbf8e90ecf63912, sin cambios)
```

Promoción curada completa tras el cierre físico de F-PRE-T29-02.
Mismo método de release ya validado en el intento R1 (snapshot commit,
nunca merge/fast-forward genérico de toda la historia de
`testing-codex`), esta vez sin usar `git reset --hard` en ningún
momento (prohibido explícitamente por la tarea) — el worktree aislado
se recreó desde cero para materializar el commit en vez de resetearlo.
Un hang de 15+ min en la reejecución de tests, causado por un comando
con una ruta de test inexistente (no por el código), fue diagnosticado
exhaustivamente antes de continuar, a pedido explícito del operador.
Batería completa reejecutada en grupos pequeños con timeouts finitos:
695 tests reales pasando, 0 fallas nuevas (6 preexistentes + 2
exclusiones de infraestructura, todas reproducidas idénticas contra el
HEAD de `testing-codex` sin modificar). Ver
`PRE_T29_PROMOTE_CERTIFIED_TESTING_TO_MAIN_AND_PRODUCTION_R2.md`.

## PRE-T29-FIX-MANIFEST-CLIENTE-IOSDEBUG-FLAG-TESTING — 2026-09-08 (1 commit, push a testing-codex, deploy TESTING SUCCESS — Production sin tocar)

```text
GIT_ACTION=1 commit + 1 push a origin/testing-codex
FIX_COMMIT_SHA=6c6fc581ad678883f4e9fbcb9dbf8e90ecf63912
FIX_COMMIT_PARENT=818b627b472e03e80034c047a51dfd3491f3add3
FIX_COMMIT_MESSAGE=fix: disable ios debug in client manifest
FILESET=public/manifest-cliente.json, src/lib/ios-pwa-debug-launch-static-contract.test.ts, src/lib/pwa-identity.test.ts
PUSH=origin/testing-codex: 818b627..6c6fc58 (HEAD=origin/testing-codex=6c6fc58, origin/main sin cambios=1de0d3c1)
TESTING_DEPLOYMENT_ID=d636ab54-7104-4e55-b9a6-6928ffc0817a (DeliGO Copy) / STATUS=SUCCESS / COMMIT=6c6fc58 (match exacto) / boot limpio, sin migraciones pendientes
TESTING_CHAT_SERVICE_REDEPLOY=SUCCESS (autodisparado por el mismo push, sin archivos propios en el diff — patrón ya conocido)
SERVED_MANIFEST_VERIFIED=SI (GET https://deligo-copy-production.up.railway.app/manifest-cliente.json → 200, start_url=/cliente, sin iosDebug)
PRODUCTION_CODE_CHANGED=NO / PRODUCTION_DEPLOYMENT=bf242d3b-35e1-4d55-8bfb-71d121e2fc6d, commit 1de0d3c1, sin cambios
```

Corrigió F-PRE-T29-02: `public/manifest-cliente.json`'s `start_url`
revertido de `/cliente?iosDebug=1` a `/cliente`, preservando el acceso
manual al panel de diagnóstico iOS (`/cliente?iosDebug=1` sigue
funcionando, sin cambios en `isIosDebugFlagEnabled`). Ver
`PRE_T29_FIX_MANIFEST_CLIENTE_IOSDEBUG_FLAG_TESTING.md`. Falta la
confirmación física en iPhone real antes de reintentar la promoción a
`main`/Production.

## PRE-T29-PROMOTE-CERTIFIED-TESTING-TO-MAIN-AND-PRODUCTION — 2026-09-08 (DETENIDA ANTES DEL PUSH — sin merge/commit/tag pusheado a testing-codex/main, un cambio de configuración Railway retenido)

```text
GIT_ACTION=NONE_PERSISTED (se construyó y verificó un commit snapshot local 245abcfa83d26f2784497e65d3be29420d162635 vía git commit-tree en un worktree aislado release/pre-t29-stable-2026-09-08 — branch y worktree eliminados al detener la tarea, el commit nunca se pusheó a ningún remoto)
RELEASE_METHOD=snapshot commit único (tree=testing-codex@818b627b472e03e80034c047a51dfd3491f3add3, parent=origin/main tip) con trailers Source-Head/Source-Merge-Base, siguiendo la convención de OPERATIONS_SECURITY_PRODUCTION_PROMOTION_R1.md
TREE_EQUIVALENCE_TO_TESTING_HEAD=SI (git diff --stat vacío, verificado byte a byte)
RAILWAY_ACTION=serviceInstanceUpdate (GraphQL vía railway api) — preDeployCommand agregado a Production/"DeliGO" (serviceId dd6b45fc-0d3d-4c38-86a6-cbb04a0025c9, environment production), valor idéntico al ya usado en TESTING: ["npx prisma migrate deploy --schema prisma/schema.prisma"]
RAILWAY_ACTION_TRIGGERED_DEPLOY=NO (config-only, deployment activo bf242d3b-35e1-4d55-8bfb-71d121e2fc6d sin cambios)
GIT_FINAL_STATE=origin/testing-codex=818b627b472e03e80034c047a51dfd3491f3add3 (sin cambios) / origin/main=1de0d3c153eaf3be068adeb004ea43feb42fc40e (sin cambios) / sin tags nuevos
STOP_REASON=F-PRE-T29-02 (public/manifest-cliente.json start_url con ?iosDebug=1 hardcodeado, sin condicional de entorno) — decisión explícita del operador de detener y corregir en testing-codex primero
```

Intento de promoción curada, detenido antes de cualquier push por
decisión explícita del operador tras encontrar un bug real de
Production durante la revisión focal de diagnósticos iOS que la propia
tarea exige. El método de release (snapshot commit + trailers) quedó
validado y es reutilizable directamente en el reintento, una vez
corregido el manifest. El único cambio persistente de infraestructura
(`preDeployCommand` de Production) es independiente del código y
permanece vigente. Ver
`PRE_T29_PROMOTE_CERTIFIED_TESTING_TO_MAIN_AND_PRODUCTION.md`.

## PRE-T29-PRODUCTION-GOOGLE-OAUTH-PENDING-SECRET-PRECONDITION — 2026-09-08 (mutación de 1 variable de entorno en Railway Production — SIN commit/push de código)

```text
GIT_ACTION=NONE (ningún commit/push/tag — sólo mutación de variable de entorno en Railway, explícitamente autorizada)
RAILWAY_ACTION=variable set GOOGLE_OAUTH_PENDING_SECRET (environment: production, service: DeliGO)
PRODUCTION_ENV_REDEPLOYMENT_ID=bf242d3b-35e1-4d55-8bfb-71d121e2fc6d
PRODUCTION_ENV_REDEPLOY_STATUS=SUCCESS
PRODUCTION_ENV_REDEPLOY_COMMIT=1de0d3c153eaf3be068adeb004ea43feb42fc40e (idéntico al commit ya desplegado — sin cambio de código, sólo rebuild para inyectar la nueva variable)
PRODUCTION_CODE_CHANGED=NO
```

Único blocker de `PRE_T29_PRODUCTION_PROMOTION_READINESS_AUDIT.md`
resuelto: `GOOGLE_OAUTH_PENDING_SECRET` (CSPRNG local, 64 caracteres,
nunca expuesto) agregada a Railway Production/"DeliGO". El cambio
disparó un redeploy automático del mismo commit, `SUCCESS`, smoke no
mutante PASS. TESTING y el resto de variables de Production sin
cambios (diff de nombres: +1 exacto). Ver
`PRE_T29_PRODUCTION_GOOGLE_OAUTH_PENDING_SECRET_PRECONDITION.md`.

## PRE-T29-PRODUCTION-PROMOTION-READINESS-AUDIT — 2026-09-08 (READ-ONLY — sin merge/commit/tag/push/deploy/mutación Railway)

```text
GIT_ACTION=NONE (auditoría estrictamente read-only; único comando de escritura fue `git merge-tree --write-tree`, que sólo agrega objetos blob/tree inofensivos a .git/objects, sin tocar working tree/index/HEAD ni ninguna referencia)
MERGE_BASE_FOUND=86609599bcbdf7979244c34298a27836e6452d3c
COMMITS_MAIN_ONLY=4 / COMMITS_TESTING_ONLY=61
RAILWAY_TESTING_COMMIT=818b627b472e03e80034c047a51dfd3491f3add3 (sin cambios)
RAILWAY_PRODUCTION_COMMIT=1de0d3c153eaf3be068adeb004ea43feb42fc40e (sin cambios, verificado también en el chat-service de Production)
PROMOTION_READY=NO / PROMOTION_BLOCKER=GOOGLE_OAUTH_PENDING_SECRET ausente en Production
```

Auditoría de disponibilidad de promoción a Production previa a P2-T29A
— cero commit/push/tag/deploy/mutación de Railway. Confirmó la
convención de promoción ya establecida (release curado con
`Source-Commit:` trailer, ver `DECISIONS_AND_INVARIANTS.md`) y
encontró un único blocker mecánico (1 variable de entorno faltante).
Ver `PRE_T29_PRODUCTION_PROMOTION_READINESS_AUDIT.md`.

## P2-T29-ESPERANDO-REPARTIDOR-ACCEPTANCE-REDESIGN-AUDIT-AND-DESIGN — 2026-09-08 (READ-ONLY — sin commit/push/deploy)

```text
GIT_ACTION=NONE (auditoría y diseño estrictamente read-only)
FINAL_CERTIFIED_TESTING_COMMIT=818b627b472e03e80034c047a51dfd3491f3add3 (sin cambios en esta tarea)
PRODUCTION_COMMIT=1de0d3c153eaf3be068adeb004ea43feb42fc40e (verificado sin cambios)
```

Auditoría profunda del lifecycle de pedidos y diseño de P2-T29 — cero
commit/push/deploy, cero cambios de producto/tests/DB. Ver
`P2_T29_ESPERANDO_REPARTIDOR_ACCEPTANCE_REDESIGN_AUDIT_AND_DESIGN.md`.

## P2-T31-R21-FINAL-DIAGNOSTICS-DISPOSITION-AND-CLOSEOUT — 2026-09-08 (READ-ONLY — sin commit/push/deploy nuevo — CIERRA P2-T31)

```text
GIT_ACTION=NONE (auditoría estrictamente read-only)
FINAL_CERTIFIED_TESTING_COMMIT=818b627b472e03e80034c047a51dfd3491f3add3 (R24, sin cambios en R21)
FINAL_CERTIFIED_TESTING_DEPLOYMENT=1f025eba-02ed-469c-9412-3c3c740d4550 (DeliGO Copy, SUCCESS, sin cambios)
PRODUCTION_COMMIT=1de0d3c153eaf3be068adeb004ea43feb42fc40e (verificado sin cambios)
P2_T31_STATUS=CLOSED_TESTING_CERTIFIED
```

R21 no realizó ningún commit/push/deploy — auditoría final read-only
de disposición de diagnósticos y decisión de closeout. El último
commit/deploy certificado de todo el epic P2-T31 sigue siendo el de
R24 (`818b627`, deployment `1f025eba-...`). Ningún commit de P2-T31 fue
promovido a `main`/Production — sigue en `1de0d3c1`, sin cambios, sin
autorización de promoción en esta tarea. Ver
`P2_T31_R21_FINAL_DIAGNOSTICS_DISPOSITION_AND_CLOSEOUT.md`.

## P2-T31-R24-IOS-CHAT-SAFE-AREA-INTERACTIVE-CONTROLS-AUDIT-FIX-TESTING-DEPLOY — 2026-09-08

Commit único, testing-codex únicamente, fix de los controles
interactivos de Chat atrapados en la safe-area de iOS (status bar/
Dynamic Island), tras la confirmación física de R23C:

```text
COMMIT_HASH=818b627b472e03e80034c047a51dfd3491f3add3
COMMIT_PARENT=1bd953a6bc97fe5dffa993d1653ee55212f012d4
COMMIT_MESSAGE=fix: keep chat controls below ios safe area
COMMITTED_FILE_COUNT=5 (chat-sheet.tsx, chat-view.tsx, sheet.tsx modificados; globals.css modificado; chat-ios-safe-area-static-contract.test.ts nuevo)
PUSH_TARGET=testing-codex (exclusivamente)
TESTING_DEPLOYMENT_ID=1f025eba-02ed-469c-9412-3c3c740d4550
TESTING_DEPLOY_STATUS=SUCCESS
TESTING_DEPLOY_EXACT_COMMIT_MATCH=SI
TESTING_SERVICE=DeliGO Copy (deligo-copy-production.up.railway.app)
PRODUCTION_COMMIT_BEFORE=1de0d3c153eaf3be068adeb004ea43feb42fc40e
PRODUCTION_COMMIT_AFTER=1de0d3c153eaf3be068adeb004ea43feb42fc40e
PRODUCTION_TOUCHED=NO
```

Fix: el header del listado de chats (`chat-sheet.tsx`) y el header de
la conversación individual (`chat-view.tsx`) recibieron
`pt-[calc(env(safe-area-inset-top,0px)+Xrem)]` en vez de un `py-*`
plano — mismo idioma ya usado en `mesa-cuenta-dialog.tsx`/`n/[slug]/
page.tsx`/`cliente/page.tsx`. El botón cerrar (X) built-in de
`sheet.tsx` (compartido por todos los Sheets de la app) recibió un
`data-slot="sheet-close"` inerte, y `globals.css` lo reposiciona SÓLO
bajo `[data-ios-debug-role="chat-sheet"]` — ningún otro Sheet de la
app se ve afectado. El fondo/full-bleed del Sheet (`h-dvh`,
`overflow-hidden`, `top:0`) no se tocó. `viewport-fit=cover` (global,
`layout.tsx`) sin cambios. Sin branching por plataforma —
`env(safe-area-inset-top)` resuelve a 0 en Android/no-notch. R23C
(`useChatDeepLink`/`useChatActorReset`/push routing/`notificationclick`)
sin ningún cambio.

12 tests nuevos (`chat-ios-safe-area-static-contract.test.ts`). Suite
Push 607/607 sin regresión, `notificationclick` 6/6 sin cambios,
R23C 21/21 sin cambios, contratos estáticos de chat existentes 76/76
sin cambios. iOS/PWA proxy: 303 pass, 5 fail preexistentes (mismo
archivo no tocado por esta tarea, ya documentado en R23C), 0 nuevas.
ESLint limpio, TypeScript 24 raw idéntico (0 nuevos), `next build`
limpio. Desplegado en TESTING (servicio "DeliGO Copy") con match
exacto de commit, logs de boot limpios, smokes `/negocio`→200,
`/cliente/`→308. Production intacta. Ver
`P2_T31_R24_IOS_CHAT_SAFE_AREA_INTERACTIVE_CONTROLS_AUDIT_FIX_TESTING_DEPLOY.md`.

## P2-T31-R23C-CHAT-ACTOR-RESET-FIRST-HYDRATION-GUARD-FIX-TESTING-DEPLOY — 2026-09-08

Commit único, testing-codex únicamente, fix del root cause PROVEN por
R23B (`useChatActorReset` borraba el chat que `useChatDeepLink` acababa
de abrir en el mismo commit de React, en la primera hidratación):

```text
COMMIT_HASH=1bd953a6bc97fe5dffa993d1653ee55212f012d4
COMMIT_PARENT=23c038af4406e7ee838d465e3d2023acf391fb5f
COMMIT_MESSAGE=fix: preserve chat state on initial auth hydration
COMMITTED_FILE_COUNT=2 (src/providers/chat-provider.tsx modificado, src/providers/chat-provider-deep-link-hydration.test.ts extendido)
PUSH_TARGET=testing-codex (exclusivamente)
TESTING_DEPLOYMENT_ID=e1fad4be-dacb-44c8-8721-48973bb18bdf
TESTING_DEPLOY_STATUS=SUCCESS
TESTING_DEPLOY_EXACT_COMMIT_MATCH=SI
TESTING_SERVICE=DeliGO Copy (deligo-copy-production.up.railway.app)
PRODUCTION_COMMIT_BEFORE=1de0d3c153eaf3be068adeb004ea43feb42fc40e
PRODUCTION_COMMIT_AFTER=1de0d3c153eaf3be068adeb004ea43feb42fc40e
PRODUCTION_TOUCHED=NO
```

Fix: `useChatActorReset` ahora ignora la transición `null -> primer
actor real` (primera hidratación de `auth-store`), tratándola distinta
de un cambio de actor real (`real -> null` logout, o `real A -> real
B`), que sigue reseteando el chat-store exactamente igual que antes.
Reproducción same-commit rigurosa: revirtiendo temporalmente sólo el
`!== null` del guard, 5/21 tests nuevos fallan; restaurado de
inmediato, 21/21 verdes. Matriz completa de 9 casos de transición de
actor cubierta (A-I). Suite Push 607/607 sin regresión (34 archivos
`*push*.test.ts`), `notificationclick` 6/6 sin cambios, ESLint limpio,
TypeScript 24 raw idéntico (0 nuevos), `next build` limpio.
`public/sw.js`/`auth-store.ts`/`chat-store.ts`/backend: **ningún
cambio**. Desplegado en TESTING (servicio "DeliGO Copy") con match
exacto de commit, logs de boot limpios, smokes `/negocio`→200,
`/cliente/`→308. Production intacta. Ver
`P2_T31_R23C_CHAT_ACTOR_RESET_FIRST_HYDRATION_GUARD_FIX_TESTING_DEPLOY.md`.

## P2-T31-R23A-CHAT-NOTIFICATION-DEEPLINK-AUTH-HYDRATION-FIX-TESTING-DEPLOY — 2026-09-08

Commit único, testing-codex únicamente, fix de la carrera de
hidratación de auth probada en R23:

```text
COMMIT_HASH=23c038af4406e7ee838d465e3d2023acf391fb5f
COMMIT_PARENT=ed58ca47a522b8190c41283818d1742887f24d31
COMMIT_MESSAGE=fix: preserve chat deep links through auth hydration
COMMITTED_FILE_COUNT=3 (1 modificado: src/providers/chat-provider.tsx; 2 tests nuevos: chat-provider-deep-link-hydration.test.ts, sw-notificationclick-target-routing.test.ts)
PUSH_TARGET=testing-codex (exclusivamente)
TESTING_DEPLOYMENT_ID=96dc9cd8-b4d6-492b-a0e6-e6566127d38c
TESTING_DEPLOY_STATUS=SUCCESS
TESTING_DEPLOY_EXACT_COMMIT_MATCH=SI
PRODUCTION_COMMIT_BEFORE=1de0d3c153eaf3be068adeb004ea43feb42fc40e
PRODUCTION_COMMIT_AFTER=1de0d3c153eaf3be068adeb004ea43feb42fc40e
PRODUCTION_TOUCHED=NO
```

Implementa el fix diseñado en R23: `useChatDeepLink`
(`src/providers/chat-provider.tsx`) ahora lee `authHasHydrated =
useAuthStore((s) => s._hasHydrated)` (campo YA existente, cero sistema
nuevo) y lo agrega a las dependencias del efecto — cuando la
hidratación termina, `consumeChatParam()` se reevalúa automáticamente,
cerrando la carrera donde un arranque en frío (tap de notificación de
chat) descartaba el deep-link `?chat=<pedidoId>` para siempre en
silencio. `consumeChatParam()` en sí no cambió ni una línea; el guard
existente (`if (!chatPedidoId) return`) previene doble apertura.

Reproducción rigurosa antes/después: se revirtió temporalmente sólo la
línea de dependencias del efecto y se confirmó que exactamente 3 de 10
tests nuevos fallan sin el fix (la reproducción de la carrera + 2
casos de camino feliz con hidratación diferida) — se restauró de
inmediato después. 16 tests nuevos en total (10 de hidratación +
6 de `notificationclick` con el `public/sw.js` real, cerrando el gap
de cobertura que R23 documentó). Suite Push 607/607 sin regresión, PWA
focal 52/52 sin regresión, ESLint/TypeScript (24 raw, 0 nuevos)/`git
diff --check`/`next build` limpios. `public/sw.js`, `src/lib/push.ts`,
`auth-store.ts`: sin ningún cambio. Stage de exactamente 3 archivos,
sin el reporte (queda untracked, precedente de R1A no generalizado).

Autodeploy Git-triggered normal a "DeliGO Copy" — deployment
`96dc9cd8-b4d6-492b-a0e6-e6566127d38c` `SUCCESS`, `meta.commitHash` ==
`23c038a` exacto. Logs de boot limpios. Validación no mutante: `/negocio`
→ 200, `/cliente/` → 308 (normal); el bundle JS desplegado confirmado
conteniendo `_hasHydrated` (evidencia complementaria al match exacto de
commit, que es la confirmación autoritativa). Ninguna suscripción/
pedido/mensaje mutado. Production confirmada sin cambios en el mismo
`railway status --json`.

`PUSH_CHAT_NOTIFICATION_TAP_ROUTING_FINDING=FIX_DEPLOYED_TESTING_
AWAITING_PHYSICAL_CONFIRMATION` — no se certifica físicamente todavía;
checklist de 2-3 casos entregado al operador (Android Negocio e iPhone
Negocio obligatorios, Negocio→Cliente recomendado). Se registraron 2
findings nuevos aportados por el operador durante esta tarea, ninguno
corregido: iOS chat safe-area de controles interactivos (bloquea
P2-T31) y Android PWA install completion UX (no bloquea, queda en
cola como tarea UX separada). Ver
`P2_T31_R23A_CHAT_NOTIFICATION_DEEPLINK_AUTH_HYDRATION_FIX_TESTING_DEPLOY.md`.

## P2-T31-R22A-ANDROID-PUSH-NOTIFICATION-ROLE-ICON-ROUTING-FIX-TESTING-DEPLOY — 2026-09-08

Commit único, testing-codex únicamente, fix de routing de ícono de
notificación probado en R22:

```text
COMMIT_HASH=ed58ca47a522b8190c41283818d1742887f24d31
COMMIT_PARENT=1d3f58a1ea5487d254b51fa8627b5935065bce3a
COMMIT_MESSAGE=fix: route push notification icons by recipient role
COMMITTED_FILE_COUNT=3 (1 modificado: public/sw.js; 2 tests: src/lib/push.test.ts modificado, src/lib/sw-push-role-icon-routing.test.ts nuevo)
PUSH_TARGET=testing-codex (exclusivamente)
TESTING_DEPLOYMENT_ID=34f5cf79-25bd-4d7a-855c-287d8bacdc4a
TESTING_DEPLOY_STATUS=SUCCESS
TESTING_DEPLOY_EXACT_COMMIT_MATCH=SI
PRODUCTION_COMMIT_BEFORE=1de0d3c153eaf3be068adeb004ea43feb42fc40e
PRODUCTION_COMMIT_AFTER=1de0d3c153eaf3be068adeb004ea43feb42fc40e
PRODUCTION_TOUCHED=NO
```

Implementa el fix diseñado en R22: el `push` event de `public/sw.js`
ahora resuelve `icon`/`badge` PRIMERO por `data.data?.role` (ya
agregado por `createNotification()`::`personalRoleFor` en
`src/lib/push.ts` — backend sin cambios), cayendo al `if/else if`
legacy por `notifType` completo e intacto como fallback exclusivamente
para payloads sin `role` (Salón/Mozo/Empleado/Operaciones y cualquier
push viejo ya encolado). El override explícito `data.icon`/`data.badge`
del payload sigue ganando siempre — sin cambios en esa línea.

26 tests nuevos ejercitando el `sw.js` REAL (`sw-push-role-icon-
routing.test.ts`, misma técnica de `sw-push-dedupe.test.ts`) + 4 tests
nuevos de `data.role` en `push.test.ts` (sin fixture de DB) — suite
Push completa 607/607 (577 baseline + 30 nuevos), PWA focal 52/52 sin
cambios, ESLint/TypeScript (24 raw, 0 nuevos)/`git diff --check`/`next
build` limpios. Reproducción antes/después del bug físico exacto de
R22 (Cliente+order_update, Negocio+chat, Repartidor+new_delivery):
FAIL→PASS confirmado. Stage selectivo de exactamente 3 archivos, sin
el reporte de esta tarea (queda untracked, convención histórica
preservada, precedente de R1A no generalizado).

Autodeploy Git-triggered normal a "DeliGO Copy" — deployment
`34f5cf79-25bd-4d7a-855c-287d8bacdc4a` `SUCCESS`, `meta.commitHash` ==
`ed58ca4` exacto. Logs de boot limpios. Validación no mutante:
`GET /sw.js` → 200, contenido byte a byte idéntico al commit (sólo
diferencia CRLF/LF de transporte), con los 3 selectores de rol y el
fallback legacy verificados estáticamente; los 3 íconos de rol siguen
respondiendo 200. Ninguna suscripción mutada, ningún pedido creado,
ningún Push real enviado. Production confirmada sin cambios en el
mismo `railway status --json`.

`ANDROID_PUSH_NOTIFICATION_ICON_ROUTING_FINDING=FIX_DEPLOYED_TESTING_
AWAITING_PHYSICAL_CONFIRMATION` — no se certifica físicamente todavía;
checklist de re-test de 3 casos entregado al operador (Cliente+
order_update obligatorio, Negocio+chat y Repartidor+new_delivery
recomendados). P2-T31 sigue abierto, "R21 final" no se ejecuta hasta
esa confirmación. Ver
`P2_T31_R22A_ANDROID_PUSH_NOTIFICATION_ROLE_ICON_ROUTING_FIX_TESTING_DEPLOY.md`.

## DELIGO-BRANDING-R1A-REVIEW-COMMIT-PUSH-TESTING-DEPLOY-AND-CONTEXT-RECONCILIATION — 2026-09-08

Commit único, testing-codex únicamente, tarea de branding independiente
de P2-T31:

```text
COMMIT_HASH=1d3f58a1ea5487d254b51fa8627b5935065bce3a
COMMIT_PARENT=39566e69647fd2b19453721214563a7b9a0ccc5e
COMMIT_MESSAGE=feat: refresh DeliGO role icons
COMMITTED_FILE_COUNT=15 (11 modificados: 8 PNG de ícono in-place + manifest-operaciones.json + sw.js + role-config.ts; 4 nuevos: icon-operaciones-192x192.png, icon-operaciones-512x512.png, pwa-role-icon-contract.test.ts, y el propio reporte DELIGO_BRANDING_R1_PWA_ROLE_ICON_REFRESH.md)
PUSH_TARGET=testing-codex (exclusivamente)
TESTING_DEPLOYMENT_ID=976a7fa7-b607-40e2-8cb4-22907f005d22
TESTING_DEPLOY_STATUS=SUCCESS
TESTING_DEPLOY_EXACT_COMMIT_MATCH=SI
PRODUCTION_COMMIT_BEFORE=1de0d3c153eaf3be068adeb004ea43feb42fc40e
PRODUCTION_COMMIT_AFTER=1de0d3c153eaf3be068adeb004ea43feb42fc40e
PRODUCTION_TOUCHED=NO
```

Despliega a TESTING el refresh de branding de las 5 superficies PWA de
rol (Cliente naranja, Negocio turquesa, Repartidor azul, Admin violeta,
Operaciones rojo — este último dejando de prestar el ícono de Negocio)
ya implementado y testeado localmente en DELIGO-BRANDING-R1. Review
independiente confirmó, contra Git y archivos reales (no sólo contra
el reporte), que el fileset coincidía exactamente con lo documentado.
Gate re-ejecutado fresco: 52 tests focales PWA/icon en 0 fail, suite
Push completa (577 tests, 33 archivos) en 0 fail (re-ejecutada por
tocar `sw.js`), ESLint limpio, TypeScript 24 raw idéntico a la
baseline (0 nuevos), `git diff --check` limpio, `next build` completo
sin errores. Stage selectivo individual (`git add --` uno por uno,
nunca wildcard) — `git diff --cached --name-status` confirmó
exactamente los 15 archivos esperados antes de commitear (14 de
producto/test + el reporte `DELIGO_BRANDING_R1_PWA_ROLE_ICON_REFRESH.md`
explícitamente autorizado por esta tarea — primer archivo jamás
trackeado bajo `codex-reports/`, ningún otro archivo de esa carpeta se
stageó). `branding-source/` (ya en `.gitignore` desde antes de esta
sesión) y `DELIGO_FULL_CONTEXT_LATEST.md` permanecen untracked; `32`
intacto.

Autodeploy Git-triggered normal a "DeliGO Copy" (sin `railway up`, sin
mutar variables/domains/DB/service settings/replicas/VAPID/secrets),
poll directo y finito (3 iteraciones): `BUILDING`→`DEPLOYING`→`SUCCESS`,
`meta.commitHash` == `1d3f58a` exacto (verificado vía `railway status
--json`, no asumido). Logs de boot limpios ("No pending migrations to
apply.", Next.js 16.1.3 "✓ Ready in 65ms"), sin error/fatal/unhandled/
500. Smokes NO destructivos: `/` → 307 (normal), los 5
`manifest-{rol}.json` → 200 `application/json`, los 10
`icon-{rol}-{192x192,512x512}.png` → 200 `image/png` con tamaño en
bytes idéntico al archivo local commiteado; `manifest-operaciones.json`
confirmado programáticamente sin `icon-negocio`; `sw.js` confirmado
sirviendo `CACHE_NAME = "deligo-v15"`. En el MISMO `railway status
--json`, el servicio Production ("DeliGO") confirmó `commitHash:
1de0d3c153eaf3be068adeb004ea43feb42fc40e` — sin cambios.

`DELIGO_BRANDING_R1_TESTING_DEPLOY_STATUS=DEPLOYED_AWAITING_PHYSICAL_
VISUAL_CHECK` — este deploy pone el branding nuevo disponible en
TESTING, pero no certifica físicamente el ícono visual del launcher
(fuera del alcance de lo que Claude puede verificar). Se registraron 3
findings (maskable safe-zone OPEN, SW cache bypass substring
OPEN_NON_BLOCKING, y un finding NUEVO: routing de ícono de notificación
Push Android — Cliente mostró el ícono de Negocio, OPEN, bloquea el
closeout de P2-T31). Ver
`DELIGO_BRANDING_R1A_REVIEW_COMMIT_PUSH_TESTING_DEPLOY.md`.

## P2-T31-R19A-REVIEW-COMMIT-PUSH-TESTING-DEPLOY — 2026-09-08

Commit único, testing-codex únicamente, exclusivamente los 4 archivos
de producto/tests ya auditados en R19/R19R/R19R1:

```text
COMMIT_HASH=39566e69647fd2b19453721214563a7b9a0ccc5e
COMMIT_PARENT=d7cc66dcce6b2367cf52e5438741b02d5a2a2a84
COMMIT_MESSAGE=fix: harden push subscription recovery
COMMITTED_FILE_COUNT=4 (2 modificados: src/hooks/use-push-notifications.ts, src/hooks/use-push-notifications-static-contract.test.ts; 2 nuevos: src/hooks/use-push-notifications-abort-retry.test.ts, src/hooks/use-push-notifications-stale-actor-backend-guard.test.ts)
PUSH_TARGET=testing-codex (exclusivamente)
TESTING_DEPLOYMENT_ID=425ff95a-5a2e-4d70-9dd1-fbae6df5ce19
TESTING_DEPLOY_STATUS=SUCCESS
TESTING_DEPLOY_EXACT_COMMIT_MATCH=SI
PRODUCTION_COMMIT_BEFORE=1de0d3c153eaf3be068adeb004ea43feb42fc40e
PRODUCTION_COMMIT_AFTER=1de0d3c153eaf3be068adeb004ea43feb42fc40e
PRODUCTION_TOUCHED=NO
```

Despliega a TESTING la mitigación completa del `AbortError` de
`PushManager.subscribe()` (R19: retry único con recheck defensivo;
R19R: guard stale-actor pre-backend; R19R1: cobertura explícita de
`MUTATION_REGISTRY_SET`/`RELEASE` con el registry real) — ver los 3
reportes correspondientes para el diseño completo. Review final
pre-commit confirmó, línea por línea, que el diff coincide exactamente
con lo ya auditado y aprobado en esas 3 tareas — cero cambios
funcionales nuevos introducidos en esta tarea. Gate de calidad
re-ejecutado fresco: 577 tests focales (`*push*.test.ts`, 33 archivos)
en 0 fail, ESLint limpio en los 4 archivos exactos, TypeScript 24
raw/18 distintos (idéntico a la baseline vigente desde R15A, 0
nuevos), `git diff --check` limpio. Stage selectivo individual (`git
add --` uno por uno, nunca wildcard) — `git diff --cached
--name-status` confirmó exactamente los 4 archivos esperados antes de
commitear.

Autodeploy Git-triggered normal a "DeliGO Copy" (sin `railway up`, sin
mutar variables/domains/DB/service settings/replicas/VAPID/secrets),
poll directo y finito: deployment `425ff95a-5a2e-4d70-9dd1-fbae6df5ce19`
en `SUCCESS`, instancia `RUNNING`, `meta.commitHash` == `39566e6`
exacto (verificado vía `railway status --json`, no asumido). Logs de
build (imagen exportada/pusheada sin error) y de boot ("No pending
migrations to apply.", Next.js "✓ Ready in 67ms") limpios, sin
error/fatal/unhandled/500. Smokes NO destructivos: `/` → 307 a
`/cliente/` (normal), `/cliente/` → 308 (normalización de slash,
normal), `/negocio` → 200, `/repartidor` → 200, `GET /api/push/
debug-guard` → `200 {"allowed":true}` (lectura), `GET /api/push/
vapid-key` → `200` (lectura pública, sin mutación) — deliberadamente
NUNCA se ejecutó `POST /api/push/subscribe` (sería una mutación). En
el MISMO `railway status --json`, el servicio Production ("DeliGO",
`branch: main`) confirmó `commitHash: 1de0d3c153eaf3be068adeb004ea43
feb42fc40e` — sin cambios.

`ANDROID_PHYSICAL_MITIGATION_CERTIFIED=NO` — este deploy pone la
mitigación disponible en TESTING, pero no la certifica físicamente.
Próxima acción: un ÚNICO reintento físico de activación en Android
Negocio, con la traza de diagnóstico armada, sobre este build exacto
(`39566e6`). Ver
`P2_T31_R19A_REVIEW_COMMIT_PUSH_TESTING_DEPLOY.md`.

## P2-T31-R15A-COMMIT-DEPLOY-AND-CLOSED-PWA-RETEST — 2026-09-07

Commit único, testing-codex únicamente, exclusivamente los 2 archivos
de producto autorizados (Skills/docs preservados fuera del commit):

```text
COMMIT_HASH=d7cc66dcce6b2367cf52e5438741b02d5a2a2a84
COMMIT_PARENT=8b49756e76a32b2641bd1099c1e8382d3be32f25
COMMIT_MESSAGE=fix: prioritize time-sensitive web push
COMMITTED_FILE_COUNT=2 (src/lib/push.ts, src/lib/push.test.ts — verificado con git diff --cached --name-status antes de commitear)
PUSH_TARGET=testing-codex (exclusivamente)
TESTING_DEPLOYMENT_ID=906d7960-10f5-449b-a1bd-a492feb91bab
TESTING_DEPLOY_STATUS=SUCCESS
TESTING_DEPLOY_EXACT_COMMIT_MATCH=SI (verificado vía `railway status --json`, meta.commitHash del deployment activo == COMMIT_HASH)
PRODUCTION_COMMIT_BEFORE=1de0d3c153eaf3be068adeb004ea43feb42fc40e
PRODUCTION_COMMIT_AFTER=1de0d3c153eaf3be068adeb004ea43feb42fc40e
PRODUCTION_TOUCHED=NO
```

Despliega a TESTING la corrección R15R sobre el fix de prioridad de
entrega de push de R15: `urgency:"high"` acotado a los 8
`NotificationType` genuinamente time-sensitive (nunca global), sin
forzar ningún `TTL` explícito (el default de la librería, 28 días,
queda intacto), y el log de éxito del proveedor gateado TESTING-only
(`isPushDebugAllowedEnvironment`) con el `statusCode` real agregado.
Gate de calidad re-ejecutado fresco sobre el estado exacto commiteado:
240 tests focales (`push*.test.ts`, 8 archivos) en 0 fail, ESLint
limpio en los 2 archivos, TypeScript 24 raw / 18 distintos (idéntico a
la baseline de R15R, 0 nuevos), `git diff --check` limpio. Autodeploy
Git-triggered normal (sin `railway up`, poll directo y finito contra
`railway status`/`railway status --json`). Logs de build y de
deployment revisados: build exportó y pusheó la imagen sin errores;
boot mostró "No pending migrations to apply", Next.js "Ready in 65ms",
sin fatal/unhandled/500 nuevos. Smokes verdes: `/` → 307 a `/cliente/`
(normal), `/cliente/` → 308 (normalización de slash, normal),
`GET /api/push/debug-guard` → `200 {"allowed":true}` (confirma que el
mismo guard reutilizado por el nuevo log de éxito de push reconoce
TESTING correctamente en el entorno real). No se generó tráfico de
push real para forzar el nuevo log `[Push] Enviado OK` — no había
ningún evento de pedido real disponible sin afectar datos reales; la
verificación del guard en runtime real (`debug-guard` → `allowed:true`)
es la evidencia sustituta aceptada por la propia tarea. Ver
`P2_T31_R15A_COMMIT_DEPLOY_AND_CLOSED_PWA_RETEST_READY.md` para el
detalle completo del preflight/stage/commit/push/deploy/smoke.

## P2-T31-R13A-PUSH-FAILURE-REPORTING-HARDENING-AND-TESTING-DEPLOY — 2026-09-06

Commit único, testing-codex únicamente:

```text
COMMIT_HASH=8b49756e76a32b2641bd1099c1e8382d3be32f25
COMMIT_PARENT=085cc0b540f51a841115697eb25dbf98d3740023
COMMIT_MESSAGE=fix: keep push failure state consistent
COMMITTED_FILE_COUNT=4 (3 tracked modificados + 1 nuevo, re-derivados de
                        Git antes del stage)
PUSH_TARGET=testing-codex (exclusivamente)
TESTING_DEPLOYMENT_ID=5de51131-d42a-485f-85e6-647904013f88
TESTING_DEPLOY_STATUS=SUCCESS
TESTING_DEPLOY_EXACT_COMMIT_MATCH=SI
PRODUCTION_COMMIT_BEFORE=1de0d3c153eaf3be068adeb004ea43feb42fc40e
PRODUCTION_COMMIT_AFTER=1de0d3c153eaf3be068adeb004ea43feb42fc40e
PRODUCTION_TOUCHED=NO
```

Despliega el hardening de `reportMutationFailureSafely` (R13): logging y
toast ahora tienen boundaries de excepción INDEPENDIENTES (antes
compartían un único `try/catch`) — un fallo de `console.error` ya no
puede impedir que se intente el `toast.error`, y ninguno de los dos
puede impedir que `finishMutation`/la traza de finalización se
ejecuten. Cero cambio de comportamiento en el camino feliz. Antes de
commitear se corrigió el wording de R13 sobre la excepción secundaria
(`SECONDARY_FAILURE_EXACT_THROW_SITE=NOT_DIRECTLY_OBSERVED`, en vez de
implicar una atribución más precisa de la que la evidencia permite).
Smokes verdes: HTTP 200 en `/cliente`/`/negocio`/`/repartidor` (redirect
307 normal en `/`); `GET /api/push/debug-guard` → `200
{"allowed":true}`; logs sin errores, "No pending migrations to apply".
Nota de proceso: polling directo y finito contra Railway (sin watchers
de fondo). Ver
`P2_T31_R13A_PUSH_FAILURE_REPORTING_HARDENING_TESTING_DEPLOY.md` para el
detalle completo del preflight/stage/commit/push/deploy/smoke.

## P2-T31-R12A-ANDROID-PHYSICAL-SUBSCRIBE-DIAGNOSTICS-TESTING-DEPLOY — 2026-09-06

Commit único, testing-codex únicamente:

```text
COMMIT_HASH=085cc0b540f51a841115697eb25dbf98d3740023
COMMIT_PARENT=70d3f826bef291f403f0e42e007187eb1b5d6688
COMMIT_MESSAGE=chore: trace physical push subscription lifecycle
COMMITTED_FILE_COUNT=5 (4 tracked modificados + 1 nuevo, re-derivados de
                        Git antes del stage)
PUSH_TARGET=testing-codex (exclusivamente)
TESTING_DEPLOYMENT_ID=13800b1d-7f00-44b7-8c42-e7b397446d2a
TESTING_DEPLOY_STATUS=SUCCESS
TESTING_DEPLOY_EXACT_COMMIT_MATCH=SI
PRODUCTION_COMMIT_BEFORE=1de0d3c153eaf3be068adeb004ea43feb42fc40e
PRODUCTION_COMMIT_AFTER=1de0d3c153eaf3be068adeb004ea43feb42fc40e
PRODUCTION_TOUCHED=NO
```

Despliega la instrumentación diagnóstica pura agregada en R12 para el
fallo físico real de first-subscribe en Android — `SUBSCRIBE_PHYSICAL_
CREATE_START/RESULT/ERROR` (bracketeando el único `await` que la traza
física probó indocumentado, `registration.pushManager.subscribe(...)`)
y `MUTATION_REGISTRY_SET/RELEASE/WAIT_FOUND/WAIT_NOT_FOUND` (en el
registro cross-remount de R2). Cero cambio de comportamiento — sólo
visibilidad para el próximo capture físico. Antes de commitear, se
corrigió una imprecisión factual de R12 (la traza SÍ incluía
`actorFamily=cliente`/`authHasHydrated=true` en `SUBSCRIBE_START`),
propagada a todas las autoridades. Smokes verdes: HTTP 200 en
`/cliente`/`/negocio`/`/repartidor` (redirect 307 normal en `/`); `GET
/api/push/debug-guard` → `200 {"allowed":true}`; logs sin errores,
"No pending migrations to apply". Nota de proceso: polling directo y
finito contra Railway (sin watchers de fondo). Ver
`P2_T31_R12A_ANDROID_DIAGNOSTICS_TESTING_DEPLOY_PENDING_PHYSICAL_RETEST.md`
para el detalle completo del preflight/stage/commit/push/deploy/smoke.

## P2-T31-R8-TESTING-COMMIT-DEPLOY-AND-PHYSICAL-RETEST — 2026-09-06

Commit único, testing-codex únicamente:

```text
COMMIT_HASH=70d3f826bef291f403f0e42e007187eb1b5d6688
COMMIT_PARENT=6380ba2b77ffe6bee1b978ef1e2480da233e61c2
COMMIT_MESSAGE=fix: separate push status and mutation limits
COMMITTED_FILE_COUNT=15 (13 tracked modificados + 2 nuevos, re-derivados
                          de Git antes del stage)
PUSH_TARGET=testing-codex (exclusivamente)
TESTING_DEPLOYMENT_ID=58f4e0a3-e562-4527-928f-e6880fbb3c09
TESTING_DEPLOY_STATUS=SUCCESS
TESTING_DEPLOY_EXACT_COMMIT_MATCH=SI
PRODUCTION_COMMIT_BEFORE=1de0d3c153eaf3be068adeb004ea43feb42fc40e
PRODUCTION_COMMIT_AFTER=1de0d3c153eaf3be068adeb004ea43feb42fc40e
PRODUCTION_TOUCHED=NO
```

Despliega el fix de rate limiting Push (bucket dividido en
`pushStatus`/`pushMutation` independientes) + semántica de error de
status corregida (429 ya no se representa como OFF confirmado) +
mensajes de mutación fallida más claros. Smokes verdes: HTTP 200 en
`/cliente`/`/negocio`/`/repartidor` (redirect 307 normal en `/`); `GET
/api/push/debug-guard` → `200 {"allowed":true}`; logs sin errores. Nota
de proceso: polling directo y finito contra Railway (sin watchers de
fondo), per instrucción explícita del usuario tras la tarea de deploy
anterior. Ver
`P2_T31_R8_TESTING_DEPLOY_PENDING_STRESS_PHYSICAL_RETEST.md` para el
detalle completo del preflight/stage/commit/push/deploy/smoke.

## P2-T31-R7-TESTING-COMMIT-DEPLOY-AND-PHYSICAL-RETEST — 2026-09-06

Commit único, testing-codex únicamente:

```text
COMMIT_HASH=6380ba2b77ffe6bee1b978ef1e2480da233e61c2
COMMIT_PARENT=925a86017a5e7546f0a6f82245c9d5fc1d344776
COMMIT_MESSAGE=fix: avoid transient push off state
COMMITTED_FILE_COUNT=14 (12 tracked modificados + 2 nuevos, re-derivados
                          de Git antes del stage)
PUSH_TARGET=testing-codex (exclusivamente)
TESTING_DEPLOYMENT_ID=41124f04-f69b-4a51-8b9d-7da562c8b6e1
TESTING_DEPLOY_STATUS=SUCCESS
TESTING_DEPLOY_EXACT_COMMIT_MATCH=SI
PRODUCTION_COMMIT_BEFORE=1de0d3c153eaf3be068adeb004ea43feb42fc40e
PRODUCTION_COMMIT_AFTER=1de0d3c153eaf3be068adeb004ea43feb42fc40e
PRODUCTION_TOUCHED=NO
```

Despliega el fix `statusResolved` (evita el flicker C4 confirmado por
evidencia física) + 2 correcciones de higiene de debug. Smokes verdes:
HTTP 200 en `/cliente`/`/negocio`/`/repartidor` (redirect 307 normal en
`/`); `GET /api/push/debug-guard` → `200 {"allowed":true}`; logs sin
errores. Nota de proceso: un polling en background para verificar el
deploy fue detenido explícitamente por el usuario
(`RAILWAY_WATCHER_POLICY=DISABLED_DUE_TO_REPEATED_STALE_WAITERS`) — la
confirmación final se hizo con polling directo finito. Ver
`P2_T31_R7_TESTING_DEPLOY_PENDING_C4_PHYSICAL_RETEST.md`.

## P2-T31-R6B-TESTING-DIAGNOSTIC-DEPLOY — 2026-09-05

Commit único, testing-codex únicamente:

```text
COMMIT_HASH=925a86017a5e7546f0a6f82245c9d5fc1d344776
COMMIT_PARENT=a8ac961bd81ee505297f81787c1cf32e3f4cd161
COMMIT_MESSAGE=chore: add testing push lifecycle diagnostics
COMMITTED_FILE_COUNT=24 (12 tracked modificados + 12 nuevos, re-derivados
                          de Git antes del stage — nunca `git add -A`/`.`)
PUSH_TARGET=testing-codex (exclusivamente)
TESTING_DEPLOYMENT_ID=85fc4026-3f92-446c-823d-e6dd00e1a611
TESTING_DEPLOY_STATUS=SUCCESS
TESTING_DEPLOY_EXACT_COMMIT_MATCH=SI
PRODUCTION_COMMIT_BEFORE=1de0d3c153eaf3be068adeb004ea43feb42fc40e
PRODUCTION_COMMIT_AFTER=1de0d3c153eaf3be068adeb004ea43feb42fc40e
PRODUCTION_TOUCHED=NO
```

Despliega exclusivamente la instrumentación diagnóstica de push
(R6+R6A+R6B) — ningún algoritmo de subscribe/unsubscribe/status/VAPID/
server-detach fue tocado. Smokes verdes: HTTP 200 en `/cliente`,
`/negocio`, `/repartidor` (redirect 307 normal en `/`); `GET
/api/push/debug-guard` → `200 {"allowed":true}` en TESTING; logs del
deployment sin errores. Autodeploy incidental de "chat en vivo" al mismo
commit (monorepo, sin intervención manual). Ver
`P2_T31_R6B_TESTING_DIAGNOSTIC_DEPLOY_PENDING_PHYSICAL_TRACE.md` para el
detalle completo del preflight/stage/commit/push/deploy/smoke.

## PRODUCTION-EMAIL-VERIFICATION-BLOCKER-CLOSURE — 2026-09-05

La evidencia del operador confirma una mutación manual de Production fuera de
esta tarea: durante la rotación de Resend, Production había quedado con la
clave vieja; tras su eliminación, Leonardo actualizó `RESEND_API_KEY` en
Production y redeployó. El deployment actual de DeliGO
(`bc4a94a9-8ee8-4ed8-8a41-e791b1911f16`) quedó en el commit
`1de0d3c153eaf3be068adeb004ea43feb42fc40e` y registró aceptación de un envío
de verificación por Resend.

```text
OPERATOR_PRODUCTION_ENV_CHANGE_CONFIRMED=SI
OPERATOR_PRODUCTION_DEPLOY_CONFIRMED=SI
PRODUCTION_DEPLOYMENT_ID=bc4a94a9-8ee8-4ed8-8a41-e791b1911f16
PRODUCTION_COMMIT=1de0d3c153eaf3be068adeb004ea43feb42fc40e
PRODUCTION_DEPLOY_TIMELINE_EXACT_VARIABLE_TIMESTAMP=UNKNOWN_NOT_EXPOSED
COMMIT_PERFORMED_THIS_TASK=NO
PUSH_PERFORMED_THIS_TASK=NO
DEPLOY_PERFORMED_THIS_TASK=NO
PRODUCTION_ENV_CHANGED_BY_THIS_TASK=NO
```

Esta entrada registra la acción del operador y no constituye un deploy
ejecutado por Codex.

## P2-T31-COMMIT-TESTING-DEPLOY-IPHONE-MATRIX-CERTIFICATION — 2026-09-05

Se creó exactamente un commit sobre R1 con el bloque acumulado R2+R3+R5+R5A
y se pusheó únicamente a `testing-codex`. El autodeploy de Railway en
`DeliGO Copy`/`TESTING` quedó SUCCESS con el commit exacto; no se ejecutó
`railway up` ni redeploy manual.

```text
COMMIT_HASH=a8ac961bd81ee505297f81787c1cf32e3f4cd161
COMMIT_PARENT=989785a3cb1613bcda3a6c67f96472058bc876b0
COMMIT_MESSAGE=fix: harden web push subscription lifecycle
TESTING_DEPLOYMENT_ID=e18111b1-fc25-4697-8ec5-475067ad3ab1
TESTING_DEPLOY_STATUS=SUCCESS
TESTING_DEPLOY_COMMIT=a8ac961bd81ee505297f81787c1cf32e3f4cd161
TESTING_DEPLOY_EXACT_COMMIT_MATCH=SI
TESTING_PUSH_RESULT=PASS
PRODUCTION_COMMIT=1de0d3c153eaf3be068adeb004ea43feb42fc40e
PRODUCTION_TOUCHED=NO
IPHONE_PHYSICAL_CERTIFICATION_STATUS=PENDING_LEONARDO
```

La misma actualización del monorepo disparó autodeploys incidentales en
`chat en vivo` (`58e3ad81-7c2a-450a-ae4a-f18a0f7802f3`) y `Review Moderation
Expiry` (`8466f6de-6f75-4f9b-a228-97205b1fa06a`); ambos terminaron SUCCESS.
No se ejecutó ninguna acción manual sobre esos servicios ni sobre otros.

## DELIGO-CONTEXT-RECONCILIATION-2026-09-05 UPDATE — commits reales P2-T25→P2-T31 (gap desde 2026-08-30 cerrado)

Esta entrada reconcilia el vacío de historia real entre el último commit
registrado en este archivo (`c05525a5...`, era Production Sync, 2026-08-30)
y el estado actual real de `testing-codex`. Ninguna entrada anterior de este
archivo se reescribe — esto sólo agrega los commits reales que faltaban.

```
CHAIN_REAL_COMMITS_TESTING_CODEX (más nuevo primero, verificado con `git log`):

989785a3cb1613bcda3a6c67f96472058bc876b0  fix: sync push notification switch state
    (P2-T31-R1 — Cliente/Negocio/Repartidor switch-state fix. PUSHEADO y
    DESPLEGADO en TESTING — DeliGO Copy. Éste es el HEAD actual de
    origin/testing-codex, y el punto sobre el que R2/R3/R5/R5A siguen
    ACUMULADOS EN WORKING TREE SIN COMMIT.)

642da152cbc29fb8880ef4dc7bd3a7c6d6ca42f7  feat: complete superadmin in-app notifications
    (P2-T26-R2 — catálogo final de 6 triggers de notificación in-app para
    SuperAdmin. PUSHEADO y DESPLEGADO en TESTING.)

913d20e7f88375675b870e2adf9216fe56edcee0  test: certify order state lock ownership
    (P2-T28 — NO_BUG confirmado + test permanente de regresión. PUSHEADO y
    DESPLEGADO en TESTING.)

1b69ee878e540d537c1b3a14d79ad88ded8d16e9  fix: harden order creation abuse controls
    (P2-T25-R2 acumulado (R2+R2A+R2B+R2C) — rate limiting de 3 buckets +
    idempotency + lock de creación de pedido. PUSHEADO y DESPLEGADO en
    TESTING.)

f43705c...  fix: harden client pwa translucent status bar   (P2-T22B/R2, previo a P2-T25, ya en el log — sin cambios de esta reconciliación)
```

```
GIT_HEAD_AT_RECONCILIATION=989785a3cb1613bcda3a6c67f96472058bc876b0
ORIGIN_TESTING_CODEX_AT_RECONCILIATION=989785a3cb1613bcda3a6c67f96472058bc876b0
ORIGIN_MAIN_AT_RECONCILIATION=1de0d3c153eaf3be068adeb004ea43feb42fc40e (Production — SIN CAMBIO, no contiene T25/T26/T28/T31)
AHEAD_OF_ORIGIN_TESTING=0 (working tree tiene diff local sin commit, no commits ahead)
WORKING_TREE_TRACKED_DIFF=9 archivos modificados (P2-T31 R2+R3+R5+R5A acumulado, ver DECISIONS_AND_INVARIANTS.md/TEST_AUTHORITY.md para detalle) + 5 archivos nuevos untracked del mismo bloque
COMMIT_PERFORMED_THIS_RECONCILIATION=NO
PUSH_PERFORMED_THIS_RECONCILIATION=NO
DEPLOY_PERFORMED_THIS_RECONCILIATION=NO
```

Cada uno de los 4 commits reales arriba fue pusheado a `origin/testing-codex`
(nunca `origin/main`/Production) y confirmado desplegado con éxito en el
servicio "DeliGO Copy" de Railway (TESTING) desde metadata real de Railway
(`railway status --json`, commit hash exacto verificado), en su propia
tarea de certificación dedicada:

- `1b69ee8` → `codex-reports/P2_T25_R2_TESTING_DEPLOY_CERTIFICATION.md`
- `913d20e` → `codex-reports/P2_T28_TESTING_DEPLOY_CERTIFICATION.md`
- `642da15` → `codex-reports/P2_T26_TESTING_DEPLOY_CERTIFICATION.md`
- `989785a` → `codex-reports/P2_T31_TESTING_DEPLOY_PENDING_ANDROID_CERTIFICATION.md`

**El diff local acumulado de P2-T31-R2+R3+R5+R5A (posterior a `989785a`) NO
está commiteado, NO está pusheado, NO está desplegado** — existe únicamente
en el working tree de esta sesión. Ver `TEST_AUTHORITY.md` y
`DECISIONS_AND_INVARIANTS.md` (entradas 2026-09-05) para el detalle completo
de qué contiene ese diff. La próxima tarea prevista
(`P2-T31-COMMIT-TESTING-DEPLOY-IPHONE-MATRIX-CERTIFICATION`) es la que
crearía el commit real de ese bloque — no ejecutada todavía.

`origin/main` (Production) permanece exactamente en
`1de0d3c153eaf3be068adeb004ea43feb42fc40e` — ninguno de los 4 commits de
P2-T25/T26/T28/T31-R1, ni el diff local de R2/R3/R5/R5A, fueron promovidos a
Production en ningún momento de esta cadena.

## PRODUCTION-SYNC-R6-R0 UPDATE — 2026-08-30

No hubo mutación Git/Railway: 0 push, 0 code deploy, 0 restart y 0 creación
de servicio/scheduler. HEAD, `origin/main` y `origin/testing-codex` siguen en
`c05525a5e0419922a484fbe6cb25c8604b8ca313`. Production conserva DeliGO
`a3d7d7a4-3732-42d7-95b6-4ecbbeae6ca3` y chat
`94927d86-a16f-45cb-80b5-2637aace0a39`, ambos SUCCESS sobre ese commit.
Solo se creó un backup lógico fuera del repo y se inspeccionó Railway.

## PRODUCTION-SYNC-R5 UPDATE — 2026-08-29

La única mutación fue la migración de base de datos autorizada #27, aplicada
una vez con exit 0. No hubo Git push, movimiento de main, code deploy,
Railway restart, activación de `preDeployCommand` ni nuevo scheduler/cron.
HEAD, `origin/main` y `origin/testing-codex` siguen en
`c05525a5e0419922a484fbe6cb25c8604b8ca313`. Los deployments actuales siguen
siendo DeliGO `a3d7d7a4-3732-42d7-95b6-4ecbbeae6ca3` y chat
`94927d86-a16f-45cb-80b5-2637aace0a39`, ambos SUCCESS sobre ese commit.

## PRODUCTION-SYNC-R5-R0-R1 UPDATE — 2026-08-29

No hubo push, movimiento de main ni deployment. Git conserva HEAD, main y
testing-codex en `c05525a5e0419922a484fbe6cb25c8604b8ca313`.
Se creó y certificó un backup Production custom con tooling oficial
PostgreSQL 18.6 y restore scratch completo; DeliGO y chat conservan deployments
R4 exactos.

## PRODUCTION-SYNC-R5-R0 UPDATE — 2026-08-29

No hubo fetch con cambios, push, movimiento de main ni deployment. HEAD,
`origin/main` y `origin/testing-codex` permanecen en
`c05525a5e0419922a484fbe6cb25c8604b8ca313`. R5-R0 se bloqueó antes de crear
backup por falta de tooling PostgreSQL 18; no se usó el cliente PostgreSQL 12.

## PRODUCTION-SYNC-R4-R2-R2 UPDATE — 2026-08-29

No hubo push ni movimiento de main en esta tarea. Se verificó
`HEAD=origin/main=origin/testing-codex=c05525a5e0419922a484fbe6cb25c8604b8ca313`.
La fuente Production de chat quedó en `main` por acción manual del operador y
generó deployment `94927d86-a16f-45cb-80b5-2637aace0a39`, `SUCCESS`, commit
exacto. DeliGO continúa en `a3d7d7a4-3732-42d7-95b6-4ecbbeae6ca3`, `SUCCESS`,
mismo commit. No hubo deploy manual.

## PRODUCTION-SYNC-R4-R2-R1 UPDATE — 2026-08-29

El preflight confirmó `origin/main` como ancestro estricto de testing con
topología 0/241. Se ejecutó exactamente `git push origin testing-codex:main`
sin force push; ambos refs quedaron en
`c05525a5e0419922a484fbe6cb25c8604b8ca313`. DeliGO creó deployment
`a3d7d7a4-3732-42d7-95b6-4ecbbeae6ca3`, commit exacto, `SUCCESS`, logs sanos y
smoke HTTP 200. La fuente de chat no se mutó: branch `testing` permanece hasta
el cambio manual seguro a `main`; no hubo deployment manual.

## PRODUCTION-SYNC-R4-R2 UPDATE — 2026-08-29

`git fetch --all --prune` confirmó topología 0/241 y heads sin cambios. El
build local pasó, pero el pre-push gate se bloqueó porque la lectura viva de
Railway Production DeliGO no muestra las tres variables Cloudinary privadas
declaradas por el operador. No hubo push, deploy, movimiento de main ni
mutación de fuente.

## PRODUCTION-SYNC-R4-R1 UPDATE — 2026-08-29

Se ejecutó `git fetch --all --prune`; los heads conservaron
`HEAD=origin/testing-codex=c05525a5e0419922a484fbe6cb25c8604b8ca313` y
`origin/main=9d1be1835b3cb01bbfa3090fb3401890f1e90c59`, con topología 0/241 y
tracked/staged diffs vacíos. Se escribió sólo una variable Railway con
`--skip-deploys`; no hubo commit, push, movimiento de main, deploy, restart ni
fuente de chat mutada. Los tres secretos Cloudinary requieren acción manual.

## PRODUCTION-SYNC-R4 UPDATE — 2026-08-29

Se ejecutó únicamente `git fetch --all --prune` y lectura de metadata. El
fast-forward `origin/main` desde `9d1be1835b3cb01bbfa3090fb3401890f1e90c59`
hacia `c05525a5e0419922a484fbe6cb25c8604b8ca313` no se realizó. No hubo
commit, push, deploy, restart ni cambio de Railway; no existen deployment IDs
de R4.

## PRODUCTION-SYNC-R3-R3-R1 UPDATE — 2026-08-29

Production fue migrada hasta #26 mediante el bundle aislado. No hubo commit,
push, deploy, restart, movimiento de `main` ni activación de preDeploy; los
heads se conservaron sin cambios.

## PRODUCTION-SYNC-R3-R3 UPDATE — 2026-08-29

Se hizo `git fetch --prune origin` y se conservaron los heads observados. No
hubo commit, push, deploy, restart, activación de preDeploy ni escritura en
Production. El bloqueo ocurrió antes de ejecutar SQL; ver
`codex-reports/PRODUCTION_SYNC_R3_R3.md`.

## PRODUCTION-SYNC-R3-R2-R1 UPDATE — 2026-08-29

La certificación scratch no cambió Git ni Railway: heads conservados, tracked
worktree limpio, sin commit, push, deploy, backup ni operación sobre Production.

## PRODUCTION-SYNC-R3-R2 UPDATE — 2026-08-29

Fresh read-only preflight retained `HEAD=origin/testing-codex` at
`c05525a5e0419922a484fbe6cb25c8604b8ca313`, `origin/main` at
`9d1be1835b3cb01bbfa3090fb3401890f1e90c59`, and tracked worktree clean.
No commit, push, deploy, backup, or Production database operation occurred.

## PRODUCTION-SYNC-R3-R1 UPDATE — 2026-08-29

Fresh verification retained the same heads and a clean tracked worktree. No
Git mutation or Railway deploy occurred.

Historial compacto de commits y deploys relevantes. Fuente: `git log`
(autoridad primaria) cruzado contra el archive legacy. No copia logs
completos — ver `codex-reports/archive/` para evidencia extensa por etapa.

## Commits (más reciente primero, relevantes a P2-T05)

## PRODUCTION-SYNC-R3 UPDATE — 2026-08-29

`origin/main=9d1be1835b3cb01bbfa3090fb3401890f1e90c59` and
`origin/testing-codex=c05525a5e0419922a484fbe6cb25c8604b8ca313` remained
unchanged. No commit, push, merge, fast-forward, or Production deploy was
performed.

```
44b9da0  fix: prevent stale push subscription detach
  parent: e172cd7
  task: P2-T13-STAGE4 local commit; recertificado adversarialmente en
    P2-T13-STAGE5 sobre los blobs; PUBLICADO en P2-T13-STAGE6
  findings: Race-B (FIX_PUSHED_TESTING_DEPLOYED_REAL_POSTGRES_HTTP_CERTIFIED,
    no RESOLVED todavía — falta cierre adversarial final Stage 7)
  PUSH=SI — único fast-forward, exit 0, e172cd7..44b9da0
  DEPLOY: DeliGO Copy (d4a85699-50cf-471b-a203-25948fe0782a) SUCCESS;
    chat en vivo (62d0e66d-5317-4e78-b494-41b8de328a08) SUCCESS; ambos
    commit exacto 44b9da0, autodeploy git-triggered, sin mutación manual
  scope: allowlist exacta de 10 paths (5 callers productivos + repository +
    tests correspondientes), 0 schema/migration/package/reportes
  Stage 6: certificación runtime real — repository primitive contra
    PostgreSQL real de TESTING (sequential stale PASS, current detach PASS,
    10/10 rondas concurrentes FINAL_SIEMPRE_V2, cross-actor/channel/
    multi-device/register-sanity PASS, cleanup 0 remanentes) + flujo HTTP
    real autenticado vía /api/push/subscribe + /api/push/unsubscribe
    (subscribe V1/V2, stale unsubscribe preserva V2, current unsubscribe
    elimina V2, malformed fail-closed, owner/channel authority, cleanup 0
    remanentes). Sin WebPush real, sin fallback DATABASE_URL, sin 5xx/
    Prisma/fatal nuevos.
  Post-push: HEAD=origin=44b9da0, AHEAD=0, BEHIND=0
  Stage 7 (2026-08-26): cierre adversarial final, read-only — re-confirmó
    Git alineado (HEAD=origin=44b9da0, 0/0) y Railway TESTING sano
    (mismo deployment d4a85699..., sin redeploy). P2-T13 = CLOSED. Sin
    nueva acción Git/Railway.
  NEXT: P2-T12 (TerminalOperativa.pushSubscription Cleanup) — no ejecutado

e172cd7  test: stabilize shared auth mocks
  parent: 9394b60
  task: H4/F22 correction local amend
  amended locally from f5571f1; f5571f1 was never pushed or deployed
  findings: F22 (RESOLVED_H4_AMENDED_AND_POSTAMEND_CERTIFIED)
  PUSH=NO DEPLOY=NO — origin/testing-codex remains at 9394b60
  scope: exact H4 allowlist of 8 test-infrastructure paths, 0 production files
  POSTAMEND_RECERTIFICATION=PASS — 7 focales 124/124; autoridad literal 34
  archivos 523/523 en aislado, combinado normal y combinado reverso

f5571f1  test: stabilize shared auth mocks
  superseded locally by e172cd7; historical object, no longer branch tip
  parent: 9394b60
  task: H4
  findings: F22 (LOCAL_COMMIT_COMPLETE_AWAITING_POSTCOMMIT_PREPUSH_REVIEW, no RESOLVED todavía)
  PUSH=NO DEPLOY=NO — commit exclusivamente LOCAL, origin/testing-codex sigue en 9394b60
  scope: test-infrastructure only (7 tests migrados + 1 helper nuevo), 0 archivos productivos
  bytes verificados hash-idénticos a los certificados en la revisión pre-commit inmediatamente anterior

9394b60  fix: reconcile personal push ui state
  parent: 47a630e
  task: H3B (F-P2-T05-23, F-P2-T05-15)
  findings resueltos: F23 (root cause de F18), F15
  push: SI (origin/testing-codex, un único intento, exitoso)
  TESTING deployment: DeliGO Copy + chat en vivo, ambos SUCCESS al commit exacto
  runtime certification: real Chrome externo (headless, perfil aislado, CDP) —
    first-enable/disable/re-enable consistentes sin reload, SERVER_DETACH_ONLY
    confirmado en runtime real

47a630e  perf: batch push fanout and bound concurrency
  parent: c66df8d
  task: H2
  findings resueltos: F21
  push: SI, TESTING deploy PASS (H1+H2 checkpoint conjunto)

c66df8d  fix: harden push fanout channel and key handling
  parent: 6dfb539
  task: H1
  findings resueltos: F19, F20
  push: SI, TESTING deploy PASS (H1+H2 checkpoint conjunto)

6dfb539  feat: fan out push notifications across devices
  task: Stage3E (push previo al hardening H1-H4)
  push: SI, TESTING deploy + smoke PASS

20209f5  fix: harden push subscription input and detach
  task: Stage3 series

f544b29  feat: integrate normalized multi-device push subscriptions
  task: Stage3 (commit original, matches f544b291d4eafef87cede748701f0cfe13d6247f
  en referencias históricas)

b05b4ff  feat: add normalized push subscription model
  task: pre-Stage3 (modelo base de subscripciones normalizadas)
```

## Estado histórico previo al final testing checkpoint

```
BRANCH=testing-codex
HEAD=e172cd7ac8245d32db89f96cf6c86ca31bb43cf2
ORIGIN/testing-codex=9394b605611deb4f10b8028a41a8bd19f7687314
AHEAD=1 BEHIND=0 (al momento de escribir este registro — reverificar siempre)
```

## Estado actual tras P2-T13-STAGE6 (post-push) — 2026-08-26

```
BRANCH=testing-codex
HEAD=44b9da06ff2fa099cf7eb5fb971b13454f33f308
ORIGIN/testing-codex=44b9da06ff2fa099cf7eb5fb971b13454f33f308
AHEAD=0 BEHIND=0 — reverificar siempre antes de cualquier acción
```

## Railway TESTING — topología conocida

```
PROJECT=amiable-rejoicing
ENVIRONMENT=TESTING (id f37d0c49-b737-49e8-be89-a00c13734fae)
LINKED_SERVICE=DeliGO Copy

Servicios que auto-despliegan desde push a `testing-codex`:
- DeliGO Copy (app Next.js principal) — dominio: deligo-copy-production.up.railway.app
- chat en vivo — dominio: chat-en-vivo-testing.up.railway.app
- DeliGO Mesa Occupancy Cron (cron, mismo repo/branch)
- Review Moderation Expiry (cron, mismo repo/branch)

Smoke esperado (histórico, no forzar si cambia legítimamente):
- DeliGO Copy: / -> 307 -> 200; /cliente/ -> 308 -> 200
- chat en vivo: / -> 200; /health -> 200
```

Un environment `production` separado existe en el mismo proyecto — NUNCA
es el target de ninguna operación de este workstream.

## P2-T05-FINAL-TESTING-CHECKPOINT — 2026-08-26

```
task: P2-T05-FINAL-TESTING-CHECKPOINT
branch: testing-codex
project: amiable-rejoicing
environment: TESTING
pre_push_head: e172cd7ac8245d32db89f96cf6c86ca31bb43cf2
pre_push_origin: 9394b605611deb4f10b8028a41a8bd19f7687314
push: SI — un único fast-forward, exit code 0
pushed_commit: e172cd7ac8245d32db89f96cf6c86ca31bb43cf2
post_push_head: e172cd7ac8245d32db89f96cf6c86ca31bb43cf2
post_push_origin: e172cd7ac8245d32db89f96cf6c86ca31bb43cf2
post_push_ahead_behind: 0 0

DeliGO Copy:
  deployment: c3cfa6ca-d953-4521-9338-7d61ac965097
  status: SUCCESS
  commit: e172cd7ac8245d32db89f96cf6c86ca31bb43cf2 (exact match)
chat en vivo:
  deployment: e24e1eea-5919-404e-b22a-b4c974bd158b
  status: SUCCESS
  commit: e172cd7ac8245d32db89f96cf6c86ca31bb43cf2 (exact match)

deployment_logs_fatal_or_startup_errors: NO
redeploy_loop: NO
http_smoke: PASS (Copy /, /login, /repartidor = 200; chat /health = 200)
manual_railway_mutation: NO
git_triggered_autodeploy: SI
production: NO
db_read_write: NO
final_closeout: PASS
next_task: P2-T05-FINAL-CLOSEOUT
```

## P2-T12-STAGE4C — Phase1 local commit — 2026-08-26

```
task: P2-T12-STAGE4C
branch: testing-codex
commit: bebd36c841f588fc9e4c74099e38a95d37d58982
parent: 44b9da06ff2fa099cf7eb5fb971b13454f33f308
subject: chore: remove dead terminal push field
commit_file_count: 1
commit_path: prisma/schema.prisma
push: NO
deploy: NO
railway_mutation: NO
production: NO
db_read_write: NO
next_task: P2-T12-STAGE4D
```

## P2-T12-STAGE4D — Phase1 post-commit/pre-push review — 2026-08-26

```
task: P2-T12-STAGE4D
phase1_commit: bebd36c841f588fc9e4c74099e38a95d37d58982
parent: 44b9da06ff2fa099cf7eb5fb971b13454f33f308
subject: chore: remove dead terminal push field
commit_file_count: 1
commit_path: prisma/schema.prisma
postcommit_review: PASS
push: NO
deploy: NO
railway_mutation: NO
production: NO
db_read_write: NO
next_task: P2-T12-STAGE4E
```

## P2-T12-STAGE4E — Phase1 exact push + TESTING deploy — 2026-08-26

```
task: P2-T12-STAGE4E
branch: testing-codex
commit: bebd36c841f588fc9e4c74099e38a95d37d58982
parent: 44b9da06ff2fa099cf7eb5fb971b13454f33f308
subject: chore: remove dead terminal push field
push: EXACTLY_ONCE
push_result: PASS
remote: origin/testing-codex
railway_project: amiable-rejoicing
railway_environment: TESTING
service: DeliGO Copy
deployment_id: 70ebc186-bd51-4afb-bb3f-3a6ae8013dcd
deployment_status: SUCCESS
deployment_commit_exact: SI
old_instance: REMOVED
current_instance: RUNNING
chat_service: chat en vivo
chat_deployment_id: 44d58165-5102-4697-8a5f-f3449061bc92
chat_deployment_status: SUCCESS
git_triggered_autodeploy: SI
manual_redeploy: NO
railway_mutation: NO
production: NO
t12_drop_applied: NO
physical_column_post: SI
terminal_runtime_smoke: PASS
fixture_cleanup: PASS
http_smoke: PASS
db_url_required_variable_value_printed: NO
database_url_fallback: NO
db_real_write: SI_ONLY_ISOLATED_TEST_FIXTURES
final_closeout: PASS
next_task: P2-T12-STAGE5A
```

## P2-T12-STAGE5A — Phase2 local migration recreation — 2026-08-26

```
task: P2-T12-STAGE5A
branch: testing-codex
phase1_commit: bebd36c841f588fc9e4c74099e38a95d37d58982
new_local_artifact: prisma/migrations/20260826230000_drop_terminal_operativa_push_subscription/migration.sql
new_local_artifact_sha256: cbd4a4684aceb41895f3d0b47335147c5470c80a90d2c434ecf51bf0ca43623d
new_local_artifact_statement_count: 1
commit: NO
push: NO
deploy: NO
railway_mutation: NO
production: NO
db_read_write: NO
schema_ts_test_mutation: NO
next_task: P2-T12-STAGE5B
```

## P2-T12-STAGE5C — Phase2 exact local commit — 2026-08-26

```
task: P2-T12-STAGE5C
branch: testing-codex
commit: 7822d84ac5ac841978a77ebef76ad93630b69f42
parent: bebd36c841f588fc9e4c74099e38a95d37d58982
subject: chore: remove dead terminal push column
commit_file_count: 1
commit_path: prisma/migrations/20260826230000_drop_terminal_operativa_push_subscription/migration.sql
committed_blob: 52501817c39ba4c3979ba0f77c687cd518c298ef
committed_blob_size: 2134
origin_testing_codex: bebd36c841f588fc9e4c74099e38a95d37d58982
ahead: 1
behind: 0
tracked_worktree_clean: SI
index_empty: SI
push: NO
deploy: NO
railway_mutation: NO
production: NO
db_read_write: NO
migration_applied: NO
next_task: P2-T12-STAGE5D
```

## P2-T12-STAGE5D — Phase2 post-commit/pre-push review — 2026-08-26

```
task: P2-T12-STAGE5D
branch: testing-codex
phase2_commit: 7822d84ac5ac841978a77ebef76ad93630b69f42
phase1_commit: bebd36c841f588fc9e4c74099e38a95d37d58982
PHASE2_COMMIT=7822d84ac5ac841978a77ebef76ad93630b69f42
PARENT=bebd36c841f588fc9e4c74099e38a95d37d58982
origin_testing_codex: bebd36c841f588fc9e4c74099e38a95d37d58982
ahead: 1
behind: 0
commit_file_count: 1
committed_blob: 52501817c39ba4c3979ba0f77c687cd518c298ef
committed_bytes: 2134
committed_sha256: cbd4a4684aceb41895f3d0b47335147c5470c80a90d2c434ecf51bf0ca43623d
postcommit_review: PASS
push: NO
deploy: NO
db_change: NO
MIGRATION_APPLIED=NO
railway_mutation: NO
production: NO
next_task: P2-T12-STAGE5E
```

## P2-T12-STAGE5E — Phase2 exact push / TESTING DROP / runtime — 2026-08-26

```
task: P2-T12-STAGE5E
branch: testing-codex
phase1_commit: bebd36c841f588fc9e4c74099e38a95d37d58982
phase2_commit: 7822d84ac5ac841978a77ebef76ad93630b69f42
origin_testing_codex: 7822d84ac5ac841978a77ebef76ad93630b69f42
ahead: 0
behind: 0
push: EXACTLY_ONCE
push_result: PASS_FAST_FORWARD
remote: origin/testing-codex
railway_project: amiable-rejoicing
railway_environment: TESTING
service: DeliGO Copy
deployment_id: cf5cca9a-e5f3-4a35-8b56-d6b90ec0c2b9
deployment_status: SUCCESS
deployment_commit_exact: SI
predeploy_exact_migration_applied: SI
old_phase1_deployment: 70ebc186-bd51-4afb-bb3f-3a6ae8013dcd
old_phase1_status: REMOVED
git_triggered_autodeploy: SI
manual_redeploy: NO
railway_mutation: NO
production: NO
t12_drop_applied: SI_TESTING_ONLY
physical_column_post: NO
terminal_runtime_smoke: PASS
replay_400: SI
revoked_context_401: SI
fixture_cleanup: PASS
fixture_rows_remaining: 0
terminal_push_side_effect: NO
webpush: NO
db_url_required_variable_value_printed: NO
database_url_fallback: NO
db_real_write: SI_ONLY_ISOLATED_TEST_FIXTURES
next_task: P2-T12-STAGE5F
```

## P2-T12-STAGE5F — final closeout — 2026-08-26

```
task: P2-T12-STAGE5F
phase1_commit: bebd36c841f588fc9e4c74099e38a95d37d58982
phase2_commit: 7822d84ac5ac841978a77ebef76ad93630b69f42
origin_testing_codex: 7822d84ac5ac841978a77ebef76ad93630b69f42
branch: testing-codex
ahead: 0
behind: 0
tracked_worktree_clean: SI
index_empty: SI
railway_project: amiable-rejoicing
railway_environment: TESTING
service: DeliGO Copy
active_commit: 7822d84ac5ac841978a77ebef76ad93630b69f42
active_deployment: cf5cca9a-e5f3-4a35-8b56-d6b90ec0c2b9
active_deployment_status: SUCCESS
old_phase1_state: REMOVED
chat_health: PASS
http_health: PASS
t12_history_count: 1
t12_successful_count: 1
pending_migrations: 0
failed_migrations: 0
physical_column: ABSENT
finding_f_p0_05: RESOLVED
p2_t12: CLOSED
new_commit: NO
amend: NO
push: NO
deploy: NO
railway_config_mutation: NO
production: NO
next_task: P2-T11 — Native Socket Post-Logout TTL Hardening
```

## P2-T11-STAGE1B — design freeze, sin acción Git — 2026-08-26

```
task: P2-T11-STAGE1B
branch: testing-codex
head_pre: 7822d84ac5ac841978a77ebef76ad93630b69f42
head_post: 7822d84ac5ac841978a77ebef76ad93630b69f42
origin_testing_codex: 7822d84ac5ac841978a77ebef76ad93630b69f42
ahead: 0
behind: 0
tracked_worktree_clean: SI
index_empty: SI
new_commit: NO
push: NO
deploy: NO
railway_mutation: NO
production: NO
db_real_read: NO
db_real_write: NO
next_task: P2-T11-STAGE2 (no ejecutado)
```

Tarea exclusivamente de diseño (READ/AUDIT/DESIGN-FREEZE-ONLY). El único
cambio de estado fue documental (`codex-reports/**`, `CODEX_REPORT.md`),
nunca en git/schema/source/tests. HEAD y origin permanecen idénticos al
cierre de P2-T12-STAGE5F.

## P2-T11-STAGE1B-R1 — reconciliación de vida de socket, sin acción Git — 2026-08-26

```
task: P2-T11-STAGE1B-R1
branch: testing-codex
head_pre: 7822d84ac5ac841978a77ebef76ad93630b69f42
head_post: 7822d84ac5ac841978a77ebef76ad93630b69f42
origin_testing_codex: 7822d84ac5ac841978a77ebef76ad93630b69f42
ahead: 0
behind: 0
tracked_worktree_clean: SI
index_empty: SI
new_commit: NO
push: NO
deploy: NO
railway_mutation: NO
production: NO
db_real_read: NO
db_real_write: NO
existing_test_executed_read_only: mini-services/chat-service/test/security.test.js (12 pass / 0 fail, sin modificar el archivo)
next_task: P2-T11-STAGE2 (no ejecutado)
```

Tarea exclusivamente de diseño/verificación (READ/AUDIT/DESIGN-
CORRECTION-ONLY). La única acción que tocó el sistema de archivos, además
de los reportes untracked, fue ejecutar un test ya existente
(`node --test`) para confirmar en runtime real un mecanismo ya presente
en el código — sin modificar ese ni ningún otro archivo tracked. HEAD y
origin permanecen idénticos al cierre de P2-T12-STAGE5F.

## P2-T11-STAGE2 — contrato de implementación congelado, sin acción Git — 2026-08-26

```
task: P2-T11-STAGE2
branch: testing-codex
head_pre: 7822d84ac5ac841978a77ebef76ad93630b69f42
head_post: 7822d84ac5ac841978a77ebef76ad93630b69f42
origin_testing_codex: 7822d84ac5ac841978a77ebef76ad93630b69f42
ahead: 0
behind: 0
tracked_worktree_clean: SI
index_empty: SI
new_commit: NO
push: NO
deploy: NO
railway_mutation: NO
production: NO
db_real_read: NO
db_real_write: NO
next_task: P2-T11-STAGE3A (no ejecutado)
```

Tarea exclusivamente de planificación (READ/AUDIT/TEST-PLANNING-ONLY).
Ninguna acción tocó git/schema/source/tests reales — sólo lectura de
código existente para congelar el contrato exacto de implementación
(allowlist por fase, contrato HTTP interno, env vars nuevas propuestas,
matrices de compatibilidad/rollback). HEAD y origin permanecen idénticos
al cierre de P2-T11-STAGE1B-R1.

## P2-T11-STAGE3A — Phase A local implementation, sin commit/push/deploy — 2026-08-26

```
task: P2-T11-STAGE3A
branch: testing-codex
head: 7822d84ac5ac841978a77ebef76ad93630b69f42
origin_testing_codex: 7822d84ac5ac841978a77ebef76ad93630b69f42
ahead: 0
behind: 0
tracked_worktree_diff: src/lib/auth.ts (modify, 13 líneas agregadas)
new_untracked_product_files: src/lib/internal-session-check-auth.ts, src/app/api/internal/realtime/session/route.ts, src/app/api/internal/realtime/session/route.test.ts
index_empty: SI (nada staged)
new_commit: NO
push: NO
deploy: NO
railway_mutation: NO
production: NO
db_real_read: NO
db_real_write: NO
future_commit_allowlist_file_count: 4
next_task: P2-T11-STAGE3B (no ejecutado)
```

Implementación local real de Phase A (endpoint interno + helper de
sesión + verificación HMAC dedicada + tests). `mini-services/**` sin
cambios (chat-service no depende todavía del endpoint). Ningún archivo
fuera del allowlist de Phase A fue tocado; un artefacto incidental
(`tsconfig.tsbuildinfo`, generado por la ejecución local de `tsc`) fue
detectado y eliminado antes del chequeo final de git. HEAD y origin
permanecen idénticos al cierre de P2-T11-STAGE2.

## P2-T11-STAGE3B — Phase A pre-commit adversarial review, sin acción Git — 2026-08-26

```
task: P2-T11-STAGE3B
branch: testing-codex
head: 7822d84ac5ac841978a77ebef76ad93630b69f42
origin_testing_codex: 7822d84ac5ac841978a77ebef76ad93630b69f42
ahead: 0
behind: 0
tracked_worktree_diff: src/lib/auth.ts (sin cambio respecto de Stage3A)
new_untracked_product_files: src/lib/internal-session-check-auth.ts, src/app/api/internal/realtime/session/route.ts, src/app/api/internal/realtime/session/route.test.ts (sin cambio respecto de Stage3A)
index_empty: SI
new_commit: NO
push: NO
deploy: NO
railway_mutation: NO
production: NO
db_real_read: NO
db_real_write: NO
temporary_adversarial_script_used: SI (creado y eliminado dentro de esta misma tarea, nunca stageado ni commiteado, verificado por git status limpio tras el borrado)
next_task: P2-T11-STAGE3C (no ejecutado)
```

Ninguna modificación de producto/test — sólo lectura, re-ejecución de
gates existentes y un script de verificación temporal fuera de commit.
HEAD y origin permanecen idénticos al cierre de P2-T11-STAGE3A.

## P2-T11-STAGE3C — Phase A exact local commit — 2026-08-26

```
task: P2-T11-STAGE3C
branch: testing-codex
commit: d0ba59dccfdd51a4aa5705d0e76d2e84ba4867d1
parent: 7822d84ac5ac841978a77ebef76ad93630b69f42
subject: feat: add internal realtime session validation endpoint
commit_file_count: 4
commit_paths: src/app/api/internal/realtime/session/route.test.ts (new), src/app/api/internal/realtime/session/route.ts (new), src/lib/auth.ts (modify), src/lib/internal-session-check-auth.ts (new)
origin_testing_codex: 7822d84ac5ac841978a77ebef76ad93630b69f42
ahead: 1
behind: 0
tracked_worktree_clean: SI
index_empty: SI
push: NO
deploy: NO
railway_mutation: NO
production: NO
db_real_read: NO
db_real_write: NO
next_task: P2-T11-STAGE3D
```

Único commit local de Phase A, precedido por: preflight fresco, hashes
de los 4 archivos reconfirmados sin mutación desde Stage3B, snapshot de
invariantes (TTL/cross-tab/chat-service/secreto dedicado), focal test
14/14 re-ejecutado, stage exacto por paths explícitos (nunca `-A`/`.`),
auditoría inmediata del índice, y lectura directa del contenido staged
antes de commitear. Post-commit: lectura directa de los blobs del commit
(`git show HEAD:<path>`) confirmando contenido idéntico y ausencia de
reportes/`32`/schema/migration/package/chat-service/Phase C dentro del
commit. Exactamente un intento de commit, exit 0, sin amend. Origin no
cambió durante la tarea. Sin push.

## P2-T11-STAGE3D — Phase A post-commit/pre-push exact-blob review, sin acción Git — 2026-08-26

```
task: P2-T11-STAGE3D
branch: testing-codex
head: d0ba59dccfdd51a4aa5705d0e76d2e84ba4867d1
head_parent: 7822d84ac5ac841978a77ebef76ad93630b69f42
tree_hash: 2beb452fb73bcf0e7aa0817b86b41d56e2fc6d9a
origin_testing_codex: 7822d84ac5ac841978a77ebef76ad93630b69f42
ahead: 1
behind: 0
tracked_worktree_clean: SI
index_empty: SI
new_commit: NO
amend: NO
push: NO
deploy: NO
railway_mutation: NO
production: NO
db_real_read: NO
db_real_write: NO
blob_ids_derived: SI (git ls-tree HEAD)
temporary_adversarial_script_reused: SI (copiado brevemente al repo, ejecutado, eliminado de inmediato, verificado limpio)
next_task: P2-T11-STAGE3E (no ejecutado)
```

Recertificación completa del commit ya existente, directamente desde los
objetos Git (`git show HEAD:<path>`, `git ls-tree HEAD`, `git grep ...
HEAD`) — nunca desde el working tree como sustituto de autoridad.
Ninguna modificación de producto/test. Origin no cambió. HEAD y origin
permanecen idénticos al cierre de P2-T11-STAGE3C.

## P2-T11-STAGE3E — Phase A TESTING push + Git-triggered autodeploy — 2026-08-27

```
task: P2-T11-STAGE3E
branch: testing-codex
head_before: d0ba59dccfdd51a4aa5705d0e76d2e84ba4867d1
origin_before: 7822d84ac5ac841978a77ebef76ad93630b69f42
push_attempt_count: 1
push_exit_code: 0
push_result: 7822d84..d0ba59d testing-codex -> testing-codex
head_after: d0ba59dccfdd51a4aa5705d0e76d2e84ba4867d1
origin_after: d0ba59dccfdd51a4aa5705d0e76d2e84ba4867d1
ahead: 0
behind: 0
deliGO_copy_deployment_id: 2b86f710-2c73-4423-ac28-2e850b0a8f6a
deliGO_copy_deployment_status: SUCCESS
chat_deployment_id: cfabdb62-2c4d-461c-9a0f-223bdaac7cb8
chat_deployment_status: SUCCESS
railway_project: amiable-rejoicing
railway_environment: TESTING
railway_mutation: NO
production: NO
db_real_read: NO
db_real_write: NO
next_task: P2-T11-STAGE4A
```

Único push normal a `origin/testing-codex`, observado exclusivamente vía
autodeploy Git-triggered (sin `railway up`/redeploy manual) con polling
finito: `DeliGO Copy` `BUILDING`→`DEPLOYING`→`SUCCESS`; `chat en vivo`
autodeployó el mismo commit y quedó sano. Logs sin errores nuevos, sin
migration nueva. HTTP health normal PASS. Endpoint interno nuevo
desplegado y fail-closed ante un probe seguro no autenticado (503). Sin
mutación de Railway, sin DB real, Production intacta.

## P2-T11-STAGE4A — Phase B local implementation, sin acción Git — 2026-08-27

```
task: P2-T11-STAGE4A
branch: testing-codex
head: d0ba59dccfdd51a4aa5705d0e76d2e84ba4867d1
origin_testing_codex: d0ba59dccfdd51a4aa5705d0e76d2e84ba4867d1
ahead: 0
behind: 0
tracked_worktree_diff: 5 archivos Phase B (3 modificados + 2 nuevos untracked)
new_commit: NO
push: NO
deploy: NO
railway_mutation: NO
production: NO
db_real_read: NO
db_real_write: NO
next_task: P2-T11-STAGE4B
```

Implementación local de Phase B en el working tree, sin ninguna acción
Git más allá de lectura. Sin commit/push/deploy en esta tarea.

## P2-T11-STAGE4B — Phase B pre-commit adversarial review, sin acción Git — 2026-08-27

```
task: P2-T11-STAGE4B
branch: testing-codex
head: d0ba59dccfdd51a4aa5705d0e76d2e84ba4867d1
origin_testing_codex: d0ba59dccfdd51a4aa5705d0e76d2e84ba4867d1
ahead: 0
behind: 0
tracked_worktree_diff: mismos 5 archivos Phase B, sin mutación desde Stage4A
new_commit: NO
push: NO
deploy: NO
railway_mutation: NO
production: NO
db_real_read: NO
db_real_write: NO
adversarial_temp_script: fuera del repo (scratchpad), eliminado al terminar
next_task: P2-T11-STAGE4C
```

Auditoría adversarial pura, sin modificar producto/test/Git. Confirmó
cero mutación desde el cierre de Stage4A.

## P2-T11-STAGE4C — Phase B exact local commit — 2026-08-27

```
task: P2-T11-STAGE4C
branch: testing-codex
head_before: d0ba59dccfdd51a4aa5705d0e76d2e84ba4867d1
origin_before: d0ba59dccfdd51a4aa5705d0e76d2e84ba4867d1
commit_attempt_count: 1
commit_exit_code: 0
commit_hash: e8d217112b1cfd6af311dda70ad2880ea8be295c
commit_parent: d0ba59dccfdd51a4aa5705d0e76d2e84ba4867d1
commit_subject: feat: enforce connect-time session validation in chat service
commit_file_count: 5
head_after: e8d217112b1cfd6af311dda70ad2880ea8be295c
origin_after: d0ba59dccfdd51a4aa5705d0e76d2e84ba4867d1
ahead: 1
behind: 0
tracked_worktree_clean: SI
index_empty: SI
new_commit: SI
amend: NO
push: NO
deploy: NO
railway_mutation: NO
production: NO
db_real_read: NO
db_real_write: NO
next_task: P2-T11-STAGE4D
```

Stage exacto por paths explícitos (`git add -- <5 paths>`, nunca
`-A`/`.`), auditoría inmediata del índice, lectura directa del contenido
staged y committed (`git show :<path>` / `git show HEAD:<path>`), y
verificación de que `staged == worktree` antes de commitear. Un único
`git commit`, exit 0, sin amend, sin segundo intento. Blobs del commit
leídos íntegros, confirmando ausencia de reportes/`32`/Phase A/schema/
package/Phase C. `AHEAD=1`/`BEHIND=0` respecto de `origin/testing-codex`,
que no cambió. Sin push.

## P2-T11-STAGE4E — TESTING secret provisioning (Railway config mutation, no Git action) — 2026-08-27

```
task: P2-T11-STAGE4E
branch: testing-codex
head: e8d217112b1cfd6af311dda70ad2880ea8be295c
origin_testing_codex: e8d217112b1cfd6af311dda70ad2880ea8be295c → unchanged (still d0ba59d ancestor topology, HEAD unchanged)
ahead: 1
behind: 0
railway_project: amiable-rejoicing
railway_environment: TESTING
railway_mutation: SI (env vars only, no schema/code)
  - REALTIME_SESSION_CHECK_SECRET set on DeliGO Copy (service c6335604-063a-4a10-9c82-b0acb9e8ca7a) — value never logged
  - REALTIME_SESSION_CHECK_SECRET set on chat en vivo — same in-memory value, never logged
  - DELIGO_MONOLITH_INTERNAL_URL=https://deligo-copy-production.up.railway.app set on chat en vivo (non-secret)
resulting_auto_deploys:
  - DeliGO Copy: 16048d9b-e487-43de-aa80-60c5957c1e39 (SUCCESS, config-triggered, same source/commit — no code change)
  - chat en vivo: 3f93511e-dba6-4ba6-9ada-6e580982b47c (SUCCESS, config-triggered, same source/commit — no code change)
authenticated_synthetic_roundtrip: PASS (200 {"valid":false})
bad_hmac_runtime: PASS (401)
stale_timestamp_runtime: PASS (401)
new_commit: NO
amend: NO
push: NO
production: NO
db_real_read: NO
db_real_write: NO
next_task: P2-T11-STAGE4F
```

Ninguna acción Git en esta tarea (HEAD sin cambio, sin commit). La
mutación fue exclusivamente configuración de Railway TESTING (dos
variables de entorno en dos servicios), con dos redeploys automáticos
resultantes del propio cambio de config — nunca un deploy manual de
código nuevo, y nunca el commit Phase B (`e8d2171`, que permanece sin
push). Dos acciones (`variable delete` de una prueba no sensible, y
`redeploy`) fueron bloqueadas por el clasificador de permisos del
harness y requirieron aprobación explícita del usuario antes de
ejecutarse.

## P2-T11-STAGE4F — Phase B TESTING push + Git-triggered autodeploy + runtime revocation certification — 2026-08-27

```
task: P2-T11-STAGE4F
branch: testing-codex
head_before: e8d217112b1cfd6af311dda70ad2880ea8be295c
origin_before: d0ba59dccfdd51a4aa5705d0e76d2e84ba4867d1
push_attempt_count: 1
push_exit_code: 0
push_result: d0ba59d..e8d2171 testing-codex -> testing-codex
head_after: e8d217112b1cfd6af311dda70ad2880ea8be295c
origin_after: e8d217112b1cfd6af311dda70ad2880ea8be295c
ahead: 0
behind: 0
chat_deployment_id: 96f0b0a8-72a9-4bd9-bb09-09bf31670cc0
chat_deployment_status: SUCCESS
chat_deployment_commit: e8d217112b1cfd6af311dda70ad2880ea8be295c
deligo_copy_deployment_id: ad726236-895a-4212-9436-1f441ce70d13
deligo_copy_deployment_status: SUCCESS
deligo_copy_deployment_commit: e8d217112b1cfd6af311dda70ad2880ea8be295c
railway_project: amiable-rejoicing
railway_environment: TESTING
railway_mutation: NO
db_real_read: SI (2 filas de fixture TESTING vía DELIGO_TEST_DATABASE_URL, prefijo P2T11_STAGE4F_)
db_real_write: SI (mismas 2 filas, creadas y eliminadas en esta tarea, 0 remanentes)
runtime_active_connect: PASS
runtime_active_reconnect: PASS
runtime_logout: PASS (POST /api/auth/logout real)
runtime_prelogout_actor_fresh_connect_after_logout: REJECTED (TOKEN_INVALID, SESSION_INVALID reason=inactive)
runtime_reject_latency_ms: 1126
runtime_independent_session_b: PASS
runtime_existing_socket_bound_model: JWT_EXPIRY (sin revocación distribuida instantánea, comportamiento esperado)
production: NO
next_task: P2-T11-STAGE5A
```

Único push normal, observado exclusivamente vía autodeploy Git-triggered
(sin `railway up`/redeploy manual) con polling finito: ambos servicios
`BUILDING`→(`DeliGO Copy` también `DEPLOYING`)→`SUCCESS` en el commit
exacto. Certificación runtime completa contra la base de datos real de
TESTING usando fixtures aisladas creadas y eliminadas en la misma tarea
(aprobado explícitamente por el usuario tras ser bloqueado por el
clasificador de permisos del harness). Sin mutación de Railway config
en esta tarea (esa fue Stage4E). Production intacta.

## P2-T11-STAGE5E — Phase C TESTING push + Git-triggered autodeploy + server-runtime certification — 2026-08-27

```
task: P2-T11-STAGE5E
branch: testing-codex
head_before: f6ca24f78a4359fdf66e213b1a449a49426c1234
origin_before: e8d217112b1cfd6af311dda70ad2880ea8be295c
push_attempt_count: 1
push_exit_code: 0
push_result: e8d2171..f6ca24f testing-codex -> testing-codex
head_after: f6ca24f78a4359fdf66e213b1a449a49426c1234
origin_after: f6ca24f78a4359fdf66e213b1a449a49426c1234
ahead: 0
behind: 0
chat_deployment_id: b2f28db3-2cba-41e2-8d4b-0bb9353d4718
chat_deployment_status: SUCCESS
chat_deployment_commit: f6ca24f78a4359fdf66e213b1a449a49426c1234
deligo_copy_deployment_id: 7ccb9998-60a5-4fe9-bf89-2ca03922cc12
deligo_copy_deployment_status: SUCCESS
deligo_copy_deployment_commit: f6ca24f78a4359fdf66e213b1a449a49426c1234
railway_project: amiable-rejoicing
railway_environment: TESTING
railway_mutation: NO
db_real_read: SI (2 filas de fixture TESTING vía DELIGO_TEST_DATABASE_URL, prefijo P2T11_STAGE5E_)
db_real_write: SI (mismas 2 filas, creadas y eliminadas en esta tarea, 0 remanentes)
runtime_deployed_actor_ttl_seconds: 120 (exp - iat medido sobre JWT real emitido por el servidor desplegado)
runtime_deployed_token_metadata_match: SI
runtime_active_connect: PASS
runtime_active_reconnect: PASS
runtime_existing_socket_expiry: PASS (desconexión real a ~119.9s, reason=server namespace disconnect, socket_disconnected reason=server namespace disconnect en el log del chat-service)
runtime_logout: PASS (POST /api/auth/logout real)
runtime_prelogout_actor_fresh_connect_after_logout: REJECTED (TOKEN_INVALID, SESSION_INVALID reason=inactive)
runtime_reject_latency_ms: 1226
runtime_independent_session_b: PASS
runtime_existing_socket_bound_model: JWT_EXPIRY_120S (TTL de 120s confirmado en runtime, ya no 300s)
production: NO
next_task: P2-T11-STAGE5F
```

Único push normal, observado exclusivamente vía autodeploy Git-triggered
(sin `railway up`/redeploy manual) con polling finito: ambos servicios
`Building`→`Deploying`→`Online`, confirmados en el commit exacto
`f6ca24f` por la metadata de despliegue de Railway (`commitHash`, no por
inferencia del éxito del push). `chat en vivo` también autodeployó a
`f6ca24f` pese a que sus archivos productivos no cambiaron (comportamiento
aceptado por el contrato de esta etapa). Certificación runtime completa
contra el servidor real de TESTING, usando fixtures aisladas creadas y
eliminadas en la misma tarea (aprobado explícitamente por el usuario tras
ser bloqueado por el clasificador de permisos del harness, igual que en
Stage4F): el TTL del actor JWT desplegado es 120s exacto (ya no 300s), un
socket existente se desconectó realmente al llegar a ese límite, y la
revocación server-side de Phase B tras logout sigue funcionando sin
regresión. Sin mutación de Railway config en esta tarea. Production
intacta. Cross-tab queda desplegada como código, sin certificación real
de navegador todavía (eso es Stage5F).

## P2-T11-STAGE5F — Phase C real same-origin browser certification, sin acción Git — 2026-08-27

```
task: P2-T11-STAGE5F
branch: testing-codex
head: f6ca24f78a4359fdf66e213b1a449a49426c1234
origin_testing_codex: f6ca24f78a4359fdf66e213b1a449a49426c1234
ahead: 0
behind: 0
tracked_worktree_clean: SI
index_empty: SI
new_commit: NO
push: NO
deploy: NO
railway_mutation: NO
production: NO
db_real_read: SI (1 fila fixture TESTING vía DELIGO_TEST_DATABASE_URL, prefijo P2T11_STAGE5F, aprobado explícitamente por el usuario)
db_real_write: SI (misma fila, creada y eliminada en esta tarea, 0 remanentes)
next_task: P2-T11-STAGE5G
```

Certificación con navegador Chromium real (Claude Browser pane, CDP, ya
disponible — nada instalado). Ninguna acción Git más allá de lectura;
HEAD y origin permanecen idénticos al cierre de Stage5E.

## P2-T11-STAGE5G — final closeout / finding disposition, sin acción Git — 2026-08-27

```
task: P2-T11-STAGE5G
branch: testing-codex
head: f6ca24f78a4359fdf66e213b1a449a49426c1234
origin_testing_codex: f6ca24f78a4359fdf66e213b1a449a49426c1234
ahead: 0
behind: 0
tracked_worktree_clean: SI
index_empty: SI
new_commit: NO
amend: NO
push: NO
deploy: NO
railway_mutation: NO
production: NO
db_real_read: NO
db_real_write: NO
new_fixture: NO
schema_change: NO
migration_change: NO
package_lockfile_change: NO
F_P2_T11_01_STATUS: RESOLVED
P2_T11: CLOSED
next_task: P2-T18-STAGE1 (Chat Cross-Tab UI Polish) — no ejecutada
```

Cierre final read/audit/report-only. Reconfirmó la topología final de
Git directamente desde los objetos (`git fetch`, `git rev-parse`,
`git rev-list --left-right --count`, `git show -s --format=...`) — el
mismo commit `f6ca24f` certificado desde Stage5C sigue siendo tanto
`HEAD` como `origin/testing-codex`, sin ningún drift a lo largo de todo
P2-T11. Ninguna acción de Git, Railway o DB real en esta etapa — sólo
lectura y reconciliación de los seis registros canónicos más
`CODEX_REPORT.md`. P2-T11 completó su historial Git con exactamente tres
push (Phase A, Phase B, Phase C) y una mutación de configuración de
Railway (Stage4E, provisión de secreto), sin ningún deploy manual ni
acceso a Production en ninguna etapa.

## RESUMEN FINAL P2-T11 (histórico, no reemplaza las entradas por etapa)

```
P2_T11_TOTAL_COMMITS=3
P2_T11_TOTAL_PUSHES=3
P2_T11_TOTAL_RAILWAY_CONFIG_MUTATIONS=1 (Stage4E, provisión de secreto)
P2_T11_TOTAL_MANUAL_REDEPLOYS=0
P2_T11_TOTAL_PRODUCTION_ACCESS=0
P2_T11_COMMIT_CHAIN=d0ba59d (Phase A) -> e8d2171 (Phase B) -> f6ca24f (Phase C)
P2_T11_FINAL_HEAD_ORIGIN=f6ca24f78a4359fdf66e213b1a449a49426c1234
```

## P2-T18-STAGE4 — F-P1-01 + F-P1-02 exact local commit, sin push — 2026-08-27

```
task: P2-T18-STAGE4
branch: testing-codex
commit: 1adcc01f5380d896bed6e46dcd11bccb90d39e07
parent: f6ca24f78a4359fdf66e213b1a449a49426c1234
subject: fix: filter own-actor echo from chat typing and read events
commit_file_count: 2
commit_paths: src/components/chat/chat-sheet.tsx (modify), src/lib/chat-consumer-static-contract.test.ts (modify)
committed_blob_chat_sheet: d752aa12ecc40902c64c415d95f17d4275dc9eed
committed_blob_test: c4f79b43b0fb4a32a11d06d79ed83d46d2e8bdc8
tree: 243396408141d2aace8db590ad296b4c2458b87a
origin_testing_codex: f6ca24f78a4359fdf66e213b1a449a49426c1234
ahead: 1
behind: 0
tracked_worktree_clean: SI
index_empty: SI
push: NO
deploy: NO
railway_mutation: NO
production: NO
db_real_read: NO
db_real_write: NO
next_task: P2-T18-STAGE5
```

Único commit local de la implementación de F-P1-01/F-P1-02, precedido
por un gate de precisión de identidad que probó, con un `throw` runtime
real del productor (`mini-services/chat-service/index.js:80`), que un
falso self-match por `undefined === undefined` es estructuralmente
imposible en producción. Stage exacto por paths explícitos, auditoría
del índice cacheado, un único intento de commit exitoso, y
recertificación posterior directamente desde los objetos Git (IDs de
blob coincidentes con los del diff pre-commit, sin drift). Origin no
cambió durante la tarea — sin push, sin deploy, sin acceso a Railway.

## P2-T18-BLOCKER-AUTH2-R4 — Fase 1 same-browser multi-actor session coexistence, exact local commit, sin push — 2026-08-28

```
task: P2-T18-BLOCKER-AUTH2-R4
branch: testing-codex
commit: c047e9eb67e97ca1b9c1ae78b4c2725f44b02ebb
parent: 1adcc01f5380d896bed6e46dcd11bccb90d39e07
subject: feat: add actor-family session cookie foundation
commit_file_count: 9
commit_paths: src/proxy.ts (modify), src/lib/auth.ts (modify), src/app/api/auth/login/route.ts (modify), src/app/api/auth/logout/route.ts (modify), src/proxy.test.ts (add), src/lib/actor-family-session-coexistence.integration.test.ts (add), src/lib/session-login-atomicity.integration.test.ts (modify), src/lib/session-login-atomicity-wiring-static-contract.test.ts (modify), src/lib/client-block-security.integration.test.ts (modify)
committed_blob_proxy_ts: 1b602a69b98436e38cfce71fd73418b008fcefec
committed_blob_auth_ts: 01c79392d21c2d9b271a4426842f11d172569f6a
committed_blob_login_route: 7c156559cb5a3974df89d4494fd5345e2eeb560b
committed_blob_logout_route: 108163e1b73e73988acc654060a96e24d889fd5f
committed_blob_proxy_test: 55b3bc434dc06e9b54e9e1bdca8d8582cd6947fe
committed_blob_actor_family_coexistence_test: c0f41142a00721320657cf68e1198701cf5b9836
committed_blob_session_login_atomicity_test: a2b9810ca773df7a4081f16ef6d7a60ad069387a
committed_blob_session_wiring_static_contract_test: 2592768f3b180c635b602c7f06f7a850794667bb
committed_blob_client_block_security_test: 9194e9b53c009c7e050f0d8e00cc56cb73af5fd3
origin_testing_codex: 1adcc01f5380d896bed6e46dcd11bccb90d39e07
ahead: 1
behind: 0
index_empty: SI
push: NO
deploy: NO
railway_mutation: NO
production: NO
db_real_read: NO
db_real_write: NO (sólo lectura de fixtures/tests contra TESTING durante el gate de tests frescos, sin escritura fuera de esos fixtures ya limpiados)
next_task: P2-T18-BLOCKER-AUTH2-R5
```

Único commit local de la Fase 1 de same-browser multi-actor session
coexistence, empaquetando el diff ya certificado precommit por
AUTH2-R3-R1 (incluida la excepción única y puntual del hunk de tipos de
`req()` en `proxy.test.ts`, autorizada explícitamente por el usuario).
Gate de fingerprint contra la autoridad certificada antes de tocar
nada, 73/73 tests frescos, lint/TSC/build sin regresiones, stage
explícito por los 9 paths exactos (nunca `git add -A`), auditoría
completa del índice cacheado (0 paths extra, sin reports, sin `32`),
comparación byte a byte de blobs staged vs. working tree certificado
(9/9), lectura línea por línea del diff cacheado completo antes de
commitear, un único `git commit` exitoso con el subject exacto
congelado, y recertificación posterior directamente desde los objetos
Git (`git ls-tree HEAD`) — 9/9 blobs commiteados idénticos a los
staged e idénticos a los certificados por AUTH2-R3-R1, sin ningún
drift. `HEAD_PARENT=origin/testing-codex` antes del commit; origin no
cambió durante la tarea — sin push, sin deploy, sin acceso a Railway,
Production intacta, root `32` nunca tocado, reportes permanecen sin
stagear.

## P2-T18-BLOCKER-AUTH2-R5 — Fase 1 postcommit prepush exact blob review, sin acción Git — 2026-08-28

```
task: P2-T18-BLOCKER-AUTH2-R5
branch: testing-codex
head: c047e9eb67e97ca1b9c1ae78b4c2725f44b02ebb (sin cambio, recertificado)
head_parent: 1adcc01f5380d896bed6e46dcd11bccb90d39e07
origin_testing_codex: 1adcc01f5380d896bed6e46dcd11bccb90d39e07 (sin movimiento)
ahead: 1
behind: 0
new_commit: NO
push: NO
deploy: NO
railway_mutation: NO
production: NO
r5_blob_match_r4: 9_of_9_pass
r5_security_matrix: 16_of_16_pass
r5_committed_9_worktree_diff: EMPTY
next_task: P2-T18-BLOCKER-AUTH2-R6
```

Recertificación independiente de sólo lectura del commit `c047e9eb`,
sin ninguna acción Git (sin commit, sin push, sin deploy) — los 9 blob
IDs y el fileset se re-derivaron directamente de `git diff-tree`/`git
ls-tree HEAD`, cada uno de los 9 blobs se leyó completo vía `git show
HEAD:<path>` con su hash recomputado de forma independiente, y la
matriz de seguridad de 16 casos se re-derivó desde cero, código por
código, directamente desde los blobs commiteados. Único hallazgo
operativo: un fallo aislado y no reproducible en un test de
concurrencia real contra Postgres TESTING, confirmado como flake
transitorio de infraestructura tras dos re-ejecuciones limpias sin
tocar código. Corrección exclusivamente documental de un bloque de
marcadores "current" desactualizado en `CODEX_REPORT.md`. Origin no se
movió en ningún momento.

## P2-T18-STAGE6 — F-P1-01 + F-P1-02 TESTING push + Git-triggered autodeploy — 2026-08-27

```
task: P2-T18-STAGE6
branch: testing-codex
commit: 1adcc01f5380d896bed6e46dcd11bccb90d39e07
parent: f6ca24f78a4359fdf66e213b1a449a49426c1234
subject: fix: filter own-actor echo from chat typing and read events
push_command: git push origin testing-codex
push_attempt_count: 1
push_force_used: NO
push_range: f6ca24f78a4359fdf66e213b1a449a49426c1234..1adcc01f5380d896bed6e46dcd11bccb90d39e07
origin_testing_codex_final: 1adcc01f5380d896bed6e46dcd11bccb90d39e07
ahead_final: 0
behind_final: 0
railway_project: amiable-rejoicing
railway_environment: TESTING
railway_environment_id: f37d0c49-b737-49e8-be89-a00c13734fae
deligo_copy_deployment_id: fb41d224-c993-4b9f-b632-eb3a5ee614b9
deligo_copy_deploy_status: SUCCESS
deligo_copy_commit_hash: 1adcc01f5380d896bed6e46dcd11bccb90d39e07
chat_en_vivo_deployment_id: b6d48c4b-1592-494d-96ef-5dca8ae36ed9
chat_en_vivo_deploy_status: SUCCESS
chat_en_vivo_commit_hash: 1adcc01f5380d896bed6e46dcd11bccb90d39e07
deploy_metadata_source: railway_status_json_commitHash_field
manual_deploy_triggered: NO
deploy_log_error_count: 0
migration_ran: NO
migration_failed: NO
prepush_health: PASS (DeliGO /login 200, chat /health 200)
postdeploy_health: PASS (DeliGO /login 200, chat /health 200)
railway_mutation: NO
railway_variables_accessed: NO
production: NO
db_real_read: NO
db_real_write: NO
real_browser: NO
next_task: P2-T18-STAGE7
```

Publicación TESTING del commit ya certificado por Stage4/Stage5:
gates frescos completos (blobs 2/2, tests 43+264+98, lint/TSC/build
limpios), baseline pre-push de ambos servicios confirmado en el commit
padre `f6ca24f`, gate TOCTOU inmediatamente antes del push sin cambios,
y **exactamente un** `git push origin testing-codex` exitoso, sin
`--force`. El autodeploy Git-triggered (nunca disparado manualmente)
llevó a `DeliGO Copy` y `chat en vivo` a `SUCCESS` en el commit exacto,
confirmado por el campo `commitHash` de Railway — no inferido. Logs de
ambos servicios sin coincidencias de error/fatal/panic/failed; sin
migración pendiente ni fallida. F-P1-01/F-P1-02 permanecen
explícitamente abiertos, en espera de certificación con navegador real
en Stage7.

## P2-T18-BLOCKER-AUTH2-R6 — Fase 1 same-browser multi-actor session coexistence, TESTING push + Git-triggered autodeploy + runtime certification — 2026-08-28

```
task: P2-T18-BLOCKER-AUTH2-R6
branch: testing-codex
commit: c047e9eb67e97ca1b9c1ae78b4c2725f44b02ebb
parent: 1adcc01f5380d896bed6e46dcd11bccb90d39e07
subject: feat: add actor-family session cookie foundation
push_command: git push origin testing-codex
push_attempt_count: 1
push_force_used: NO
push_range: 1adcc01f5380d896bed6e46dcd11bccb90d39e07..c047e9eb67e97ca1b9c1ae78b4c2725f44b02ebb
origin_testing_codex_final: c047e9eb67e97ca1b9c1ae78b4c2725f44b02ebb
ahead_final: 0
behind_final: 0
railway_project: amiable-rejoicing
railway_environment: TESTING
railway_environment_id: f37d0c49-b737-49e8-be89-a00c13734fae
deligo_copy_deployment_id: 2b2c2771-9430-4ff5-91b1-dad48ecdbc95
deligo_copy_deploy_status: SUCCESS
deligo_copy_commit_hash: c047e9eb67e97ca1b9c1ae78b4c2725f44b02ebb
chat_en_vivo_deployment_id: c3873b8a-d5db-485d-a0fd-92e9e425b860
chat_en_vivo_deploy_status: SUCCESS
chat_en_vivo_commit_hash: c047e9eb67e97ca1b9c1ae78b4c2725f44b02ebb
deploy_metadata_source: railway_status_json_commitHash_field
manual_deploy_triggered: NO
deploy_log_error_count: 0
migration_ran: NO (27 migrations found, no pending migrations to apply)
migration_failed: NO
prepush_health: PASS (DeliGO /login 200, chat /health 200)
postdeploy_health: PASS (DeliGO /login 200, chat /health 200)
runtime_security_matrix: 16_of_16_pass
fixture_prefix: P2T18_AUTH2_R6_
fixture_cleanup: PASS (0 remanentes)
railway_mutation: NO
railway_variables_accessed: NO
production: NO
db_real_read: SI (fixtures TESTING vía Prisma directo, DELIGO_TEST_DATABASE_URL exclusivamente)
db_real_write: SI (mismo alcance — creación y limpieza de fixtures aisladas)
real_browser: NO
next_task: P2-T18-BLOCKER-AUTH2-R7
```

Publicación TESTING de la Fase 1 de same-browser multi-actor session
coexistence (foundation server-side), certificada precommit por
AUTH2-R3-R1, commiteada localmente en AUTH2-R4, recertificada
independientemente desde los objetos Git en AUTH2-R5. Revalidación
prepush fresca (corrida DECISIVA única, sin reintentos permitidos:
73/73 a la primera; 16/16 seguridad re-confirmada desde los blobs;
lint/TSC/build sin regresiones; Railway confirmado en
`amiable-rejoicing`/`TESTING` sin deploy concurrente), y **exactamente
un** `git push origin testing-codex` exitoso, sin `--force`. El
autodeploy Git-triggered (nunca disparado manualmente) llevó a
`DeliGO Copy` y `chat en vivo` a `SUCCESS` en el commit exacto,
confirmado por el campo `commitHash` de Railway — no inferido. Logs de
ambos servicios limpios; sin migración pendiente (este commit no
modifica schema). Certificación runtime real contra el backend
desplegado (no local) mediante un harness temporal externo al repo
(eliminado al finalizar) con fixtures TESTING aislados y limpiados: 16
casos de seguridad probados en producción-TESTING real — backward
compatibility del cliente actual, coexistencia simultánea de ambas
cookies de familia, aislamiento estricto por path (verificado por
ID/slug exacto de cada fixture propio), fail-closed ante selectores
conflictivos/malformados/desconocidos, header interno spoofeado sin
autoridad, ausencia de efecto secundario de `Set-Cookie`, ausencia de
fallback cruzado de familia, logout acotado exactamente a la familia
seleccionada, y transición legacy funcional sin fuga cruzada. Fase 2
(activación del lado cliente) explícitamente NO iniciada.

## P2-T18-BLOCKER-AUTH2-R7 — Fase 2 client activation, pre-implementation contract revalidation, sin acción Git — 2026-08-28

```
task: P2-T18-BLOCKER-AUTH2-R7
branch: testing-codex
head: c047e9eb67e97ca1b9c1ae78b4c2725f44b02ebb (sin cambio)
origin_testing_codex: c047e9eb67e97ca1b9c1ae78b4c2725f44b02ebb (sin movimiento)
ahead: 0
behind: 0
new_commit: NO
push: NO
deploy: NO
railway_mutation: NO
production: NO
db_real_read: NO
db_real_write: NO
real_browser: NO
phase2_reconciled_product_allowlist_count: 7
next_task: P2-T18-BLOCKER-AUTH2-R8
```

Tarea de sólo lectura/diseño — sin ninguna acción Git. Revalidó el
contrato client-side de Fase 2 contra el código actual: 3 callers
reales de `/api/auth/me` no detectados por el diseño histórico
(`use-suspension-check.ts`, `login/page.tsx`, `auth-modal.tsx`) suman
al allowlist; `realtime-manager.ts` sale del allowlist (no requiere
cambio). Congeló fuente de verdad de familia activa, diseño de
storage, transición legacy, contrato cross-tab, matriz de seguridad de
20 casos y aceptación de 10 puntos, allowlist de producto (7) y de
test (5 mandatorios + 6 de regresión). Cero mutación de código.

`P2-T18-BLOCKER-AUTH2-R8` (implementación local), `-R9` (revisión
adversarial, BLOCK por 2 gaps de cobertura) y `-R9-R1` (cierre de esos
2 gaps, sólo-test) transcurrieron todas sin ninguna acción Git —
`HEAD=ORIGIN=c047e9eb` sin cambio en las tres, `new_commit=NO` en las
tres. Ver `codex-reports/CURRENT_TASK.md`/archives correspondientes
para el detalle completo de cada una; no repetido aquí por no haber
actividad Git que registrar.

## P2-T18-BLOCKER-AUTH2-R10 — Fase 2, commit local exacto (sin push) — 2026-08-28

```
task: P2-T18-BLOCKER-AUTH2-R10
branch: testing-codex
head_pre: c047e9eb67e97ca1b9c1ae78b4c2725f44b02ebb
origin_pre: c047e9eb67e97ca1b9c1ae78b4c2725f44b02ebb
ahead_pre: 0
behind_pre: 0
new_commit: SI
commit_hash: a1579f11e79a41b90c6df4d2e8573ca9a669b856
commit_parent: c047e9eb67e97ca1b9c1ae78b4c2725f44b02ebb
commit_subject: feat: enable actor-family client auth coexistence
commit_files: 11 (7 producto M, 4 test — 3 A nuevos + 1 M)
head_final: a1579f11e79a41b90c6df4d2e8573ca9a669b856
origin_final: c047e9eb67e97ca1b9c1ae78b4c2725f44b02ebb (sin cambio)
ahead_final: 1
behind_final: 0
push: NO
deploy: NO
railway_mutation: NO
production: NO
db_real_read: SI (sólo DELIGO_TEST_DATABASE_URL, suite ya certificada, sin escritura fuera de fixtures)
db_real_write: NO
real_browser: NO
next_task: P2-T18-BLOCKER-AUTH2-R11
```

Primer commit de Fase 2 (cliente) — Fase 1 (servidor) sigue siendo el
único commit de esta cadena ya desplegado en TESTING
(`c047e9eb`, R6). Staging explícito de los 11 paths exactos vía
`git add --` (nunca `-A`), auditado el índice (0 archivo fuera del
allowlist), commit único creado sin amend/sin segundo commit,
recertificado desde los objetos Git (`git diff-tree`, `git show
--name-only`, `git ls-tree HEAD` por cada path) — 11/11 blobs
commiteados idénticos a los staged/certificados por R9-R1, working
tree limpio contra HEAD. `AHEAD=1`/`BEHIND=0` contra
`origin/testing-codex`, que permanece exactamente en `c047e9eb` — la
rama local está un commit adelante del remoto, deliberadamente sin
empujar (push explícitamente prohibido en esta etapa). El commit
`a1579f11e79a41b90c6df4d2e8573ca9a669b856` es candidato a push en una
etapa futura (`P2-T18-BLOCKER-AUTH2-R11` primero recertifica
postcommit/prepush; el push en sí queda para una etapa posterior aún
no definida) — no autodeploy, no Railway, no Production tocados.

## P2-T18-BLOCKER-AUTH2-R11 — recertificación postcommit/prepush independiente, sin acción Git — 2026-08-28

```
task: P2-T18-BLOCKER-AUTH2-R11
branch: testing-codex
head: a1579f11e79a41b90c6df4d2e8573ca9a669b856 (sin cambio)
origin_testing_codex: c047e9eb67e97ca1b9c1ae78b4c2725f44b02ebb (sin movimiento)
ahead: 1
behind: 0
new_commit: NO
push: NO
deploy: NO
railway_mutation: NO
production: NO
db_real_read: SI (sólo DELIGO_TEST_DATABASE_URL, suite ya certificada, sin escritura fuera de fixtures)
db_real_write: NO
real_browser: NO
next_task: P2-T18-BLOCKER-AUTH2-R12
```

Tarea de recertificación pura — sin ninguna acción Git de escritura
(sólo lectura: `diff-tree`, `ls-tree`, `show`, `diff`, `show --check`,
`diff --check`, `rev-parse`, `rev-list`, `fetch --prune`). Confirmó
que el commit `a1579f1` es exactamente el diff que R9-R1 certificó —
11/11 blobs, 0 paths extra, 0 hunks sin clasificar, vecinos congelados
sin diff entre `HEAD^` y `HEAD`. `P2_T18_PHASE2_COMMIT_TECHNICALLY_CERTIFIED=SI`,
`P2_T18_PHASE2_SAFE_TO_PUSH=YES_AFTER_FRESH_R12_PREPUSH_GATES` — R12
debe repetir estos gates completamente frescos inmediatamente antes de
cualquier push, mismo patrón que R6 exigió para Fase 1.

## P2-T18-BLOCKER-AUTH2-R12 — Fase 2, push exacto a TESTING + autodeploy certificado — 2026-08-28

```
task: P2-T18-BLOCKER-AUTH2-R12
branch: testing-codex
head_pre: a1579f11e79a41b90c6df4d2e8573ca9a669b856
origin_pre: c047e9eb67e97ca1b9c1ae78b4c2725f44b02ebb
ahead_pre: 1
behind_pre: 0
new_commit: NO
push: SI
push_movement: c047e9eb67e97ca1b9c1ae78b4c2725f44b02ebb..a1579f11e79a41b90c6df4d2e8573ca9a669b856
force_push: NO
head_post: a1579f11e79a41b90c6df4d2e8573ca9a669b856
origin_post: a1579f11e79a41b90c6df4d2e8573ca9a669b856
ahead_post: 0
behind_post: 0
deploy: SI (Git-triggered autodeploy únicamente, nunca manual)
railway_mutation: NO
production: NO
db_real_read: SI (sólo DELIGO_TEST_DATABASE_URL, suite ya certificada, sin escritura fuera de fixtures)
db_real_write: NO
real_browser: NO
next_task: P2-T18-BLOCKER-AUTH2-R13
```

Segundo push de la cadena AUTH2 (el primero, R6, empujó Fase 1
server). Repitió en fresco toda la revalidación decisiva — 11/11
fileset/blobs idénticos a R11, vecinos congelados sin diff entre
`HEAD^`/`HEAD`, 133/133 tests a la primera corrida (quinta
confirmación consecutiva del mismo total), 20/20 seguridad, 10/10
aceptación, mutation authority 12/12 por identidad de blobs, lint/TSC/
`git show --check`/`git diff --check`/build limpios, fingerprint 11/11
estable. Confirmó Railway inequívocamente en
`amiable-rejoicing`/`TESTING` (`f37d0c49-b737-49e8-be89-a00c13734fae`,
nunca Production), sin deploy concurrente — ambos servicios `SUCCESS`/
`RUNNING` en el commit padre `c047e9eb`, con los mismos deployment IDs
históricos de R6 (`2b2c2771`/`c3873b8a`) sin redeploy intermedio — y
health prepush limpio (`/login`=200, `/`=307, `/health`=200).

Con todos los gates en verde, ejecutó **exactamente un**
`git push origin testing-codex` sin `--force` — movimiento remoto
exactamente `c047e9eb..a1579f1`, confirmado inmediatamente después:
`HEAD=ORIGIN=a1579f11`, `AHEAD=0`/`BEHIND=0`. Observó únicamente (sin
`railway up`/`deploy`/`redeploy` manual) el autodeploy Git-triggered
vía polling read-only de `railway status --json` cada 15s hasta estado
terminal:

```
SERVICE=DeliGO Copy
DEPLOYMENT_ID=78625067-b614-4ee9-9c90-0abbea65021f (nuevo, distinto del histórico 2b2c2771)
PROGRESSION=BUILDING → DEPLOYING → SUCCESS (~90s)
COMMIT_HASH=a1579f11e79a41b90c6df4d2e8573ca9a669b856 (confirmado desde latestDeployment.meta.commitHash)

SERVICE=chat en vivo
DEPLOYMENT_ID=1916b7af-729c-4dc9-9822-abc200585cb7 (nuevo, distinto del histórico c3873b8a)
STATUS=SUCCESS
COMMIT_HASH=a1579f11e79a41b90c6df4d2e8573ca9a669b856
```

Ambos `commitHash` confirmados desde la metadata real de Railway —
nunca inferidos del éxito del `git push`. Logs de ambos servicios sin
`error`/excepción (DeliGO Copy: "No pending migrations to apply",
esperado, Fase 2 no toca schema; chat en vivo: "listening on port
8080"). Health postdeploy limpio en ambos. Ejecutó un smoke de
regresión de Fase 1 server sin navegador y sin campaña de fixtures
nueva (7 requests HTTP directos) — fail-closed uniforme sin importar
el valor del selector `actorFamily`, sin `Set-Cookie` filtrado, sin
fallback cruzado de familia, sin ningún 5xx. `PHASE2_DEPLOYED_FROM_EXACT_COMMIT=SI`
confirmado; `PHASE2_BROWSER_BEHAVIOR_CERTIFIED=NO` — resultado
explícitamente esperado de esta etapa, la certificación real de
navegador queda íntegramente para `P2-T18-BLOCKER-AUTH2-R13`. Cero
navegador real, cero fixture manual nueva, cero mutación de Railway,
Production intacta.

## P2-T18-BLOCKER-AUTH2-R13 — certificación real-browser — sin acción Git/deploy — 2026-08-28

```
task: P2-T18-BLOCKER-AUTH2-R13
branch: testing-codex
head_pre: a1579f11e79a41b90c6df4d2e8573ca9a669b856
origin_pre: a1579f11e79a41b90c6df4d2e8573ca9a669b856
ahead_pre: 0
behind_pre: 0
new_commit: NO
push: NO
deploy: NO
railway_mutation: NO
production: NO
db_real_read: SI (DELIGO_TEST_DATABASE_URL exclusivamente, fixtures P2T18_AUTH2_R13_)
db_real_write: SI (1 Cliente + 1 Negocio + 1 Producto + 1 Pedido creados y luego eliminados en su totalidad, incluidas 2 filas Sesion huérfanas)
real_browser: SI (Claude in Chrome, navegador real elegido explícitamente por el usuario — "Browser 2")
head_final: a1579f11e79a41b90c6df4d2e8573ca9a669b856
origin_final: a1579f11e79a41b90c6df4d2e8573ca9a669b856
ahead_final: 0
behind_final: 0
index_empty_final: SI
source_test_worktree_clean: SI
result: BLOCKED_REAL_BROWSER_PRODUCT_DEFECT
next_task: P2-T18-BLOCKER-AUTH2-R13-R1
```

R13 no realiza ninguna acción de Git ni de deploy — es exclusivamente
una certificación de comportamiento contra TESTING ya desplegado en
`a1579f11` desde R12. El único movimiento real de esta etapa fue en la
base de datos TESTING aislada (fixtures creados y luego eliminados por
completo) y en el navegador real (login/logout de UI, storage/cookies
limpiados). Git permanece exactamente donde R12 lo dejó:
`HEAD=ORIGIN=a1579f11e79a41b90c6df4d2e8573ca9a669b856`,
`AHEAD=0`/`BEHIND=0`, índice vacío, `src/` sin cambios. Ningún commit
nuevo fue creado porque no se corrigió ningún código — regla explícita
de la etapa ante el defecto real descubierto (`F-P2-T18-AUTH02`). La
próxima acción de Git de esta cadena ocurrirá recién en
`P2-T18-BLOCKER-AUTH2-R13-R1`, cuando se implemente y commitee la
corrección focal aislada.

## P2-T18-BLOCKER-AUTH2-R13-R1 — reconciliación read-only de F-P2-T18-AUTH02 — sin acción Git/deploy — 2026-08-28

```
task: P2-T18-BLOCKER-AUTH2-R13-R1
branch: testing-codex
head_pre: a1579f11e79a41b90c6df4d2e8573ca9a669b856
origin_pre: a1579f11e79a41b90c6df4d2e8573ca9a669b856
ahead_pre: 0
behind_pre: 0
new_commit: NO
push: NO
deploy: NO
railway_mutation: NO
production: NO
db_real_read: NO
db_real_write: NO
real_browser: NO
head_final: a1579f11e79a41b90c6df4d2e8573ca9a669b856
origin_final: a1579f11e79a41b90c6df4d2e8573ca9a669b856
ahead_final: 0
behind_final: 0
index_empty_final: SI
source_test_worktree_clean: SI
result: PASS_AUTH02_ROOT_CAUSE_SCOPE_AND_FIX_CONTRACT_REFROZEN
next_task: P2-T18-BLOCKER-AUTH2-R13-R2
```

Tarea puramente de lectura de código (release completo de
`src/proxy.ts`, `Glob`/`Grep` exhaustivos sobre `src/app/api/chat/**`,
`src/app/api/push/**`, `src/app/api/realtime/**` y los 11 call sites
cliente reales) — ninguna base de datos tocada, ningún navegador
usado, ningún archivo de producto o test mutado. Git permanece
exactamente donde R13 lo dejó:
`HEAD=ORIGIN=a1579f11e79a41b90c6df4d2e8573ca9a669b856`,
`AHEAD=0`/`BEHIND=0`, índice vacío, `src/` sin cambios — verificado al
inicio y al final de la etapa, idéntico en ambos puntos. La próxima
acción de Git de esta cadena ocurrirá en
`P2-T18-BLOCKER-AUTH2-R13-R2`, cuando se implemente localmente el
contrato de 7 archivos de producto + 7 de test congelado en esta
etapa.

## P2-T18-BLOCKER-AUTH2-R13-R4 — Fase 2 (AUTH02), commit local exacto (sin push) — 2026-08-29

```
task: P2-T18-BLOCKER-AUTH2-R13-R4
branch: testing-codex
head_pre: a1579f11e79a41b90c6df4d2e8573ca9a669b856
origin_pre: a1579f11e79a41b90c6df4d2e8573ca9a669b856
ahead_pre: 0
behind_pre: 0
index_empty_pre: SI
new_commit: SI
commit_hash: fe0e11d0f6cf94db8a28ca98595fcbe3ea59623f
commit_parent: a1579f11e79a41b90c6df4d2e8573ca9a669b856
commit_subject: fix: scope shared auth requests by actor family
commit_files: 14 (7 producto M, 7 test - 3 A nuevos + 4 M)
head_final: fe0e11d0f6cf94db8a28ca98595fcbe3ea59623f
origin_final: a1579f11e79a41b90c6df4d2e8573ca9a669b856 (sin cambio)
ahead_final: 1
behind_final: 0
index_empty_final: SI
push: NO
deploy: NO
railway_mutation: NO
production: NO
db_real_read: NO
db_real_write: NO
real_browser: NO
next_task: P2-T18-BLOCKER-AUTH2-R13-R5
```

Segundo commit de esta cadena de Fase 2/AUTH02 (el primero,
`a1579f11`, ya está desplegado en TESTING desde R12 — este es el
commit del defecto F-P2-T18-AUTH02 descubierto por R13, corregido
localmente por R13-R2 y certificado por la larga cadena adversarial
R13-R3 a R13-R3-RETRY-2-R2-R1A). Staging explícito de los 14 paths
exactos vía `git add --` (nunca `-A`/`-u`/`commit -a`), auditado el
índice (0 archivo fuera del allowlist — 0 reportes, 0 root `32`, 0
schema/migración/package), probado `staged == worktree == certificado`
14/14 vía blob hashing directo antes de commitear. Commit único creado
sin amend/sin segundo commit, recertificado desde los objetos Git
(`git diff-tree`, `git show --name-status`, `git rev-parse
"HEAD:<path>"` por cada uno de los 14 paths comparado contra `git
hash-object`) — 14/14 blobs commiteados idénticos a los
staged/certificados por R13-R3-RETRY-2-R2-R1A, worktree sin diff
restante para los 14 paths contra `HEAD`. `AHEAD=1`/`BEHIND=0` contra
`origin/testing-codex`, que permanece exactamente en `a1579f11` — la
rama local queda un commit adelante del remoto, deliberadamente sin
empujar (push explícitamente prohibido en esta etapa). El commit
`fe0e11d0f6cf94db8a28ca98595fcbe3ea59623f` incluye una excepción de
infraestructura de TESTING aceptada por el usuario
(`EX-P2-T18-SEC-BLOCK-1-P2028`, ver `codex-reports/FINDINGS.md`,
`F-P2-TESTINFRA-01`) que NO modifica ningún byte de source/test — es
candidato a push en `P2-T18-BLOCKER-AUTH2-R13-R6`, después de que
`P2-T18-BLOCKER-AUTH2-R13-R5` recertifique postcommit/prepush de forma
independiente — no autodeploy, no Railway, no Production tocados.

## P2-T18-BLOCKER-AUTH2-R13-R6 — Fase 2 (AUTH02), push exacto a TESTING + autodeploy certificado — 2026-08-29

```
task: P2-T18-BLOCKER-AUTH2-R13-R6
branch: testing-codex
head_pre: fe0e11d0f6cf94db8a28ca98595fcbe3ea59623f
origin_pre: a1579f11e79a41b90c6df4d2e8573ca9a669b856
ahead_pre: 1
behind_pre: 0
new_commit: NO
push: SI
push_movement: a1579f11e79a41b90c6df4d2e8573ca9a669b856..fe0e11d0f6cf94db8a28ca98595fcbe3ea59623f
force_push: NO
head_post: fe0e11d0f6cf94db8a28ca98595fcbe3ea59623f
origin_post: fe0e11d0f6cf94db8a28ca98595fcbe3ea59623f
ahead_post: 0
behind_post: 0
deploy: SI (Git-triggered autodeploy únicamente, nunca manual)
railway_mutation: NO
production: NO
db_real_read: NO
db_real_write: NO
real_browser: NO
next_task: P2-T18-BLOCKER-AUTH2-R13-R7
```

Tercer push de la cadena AUTH2 (R6 empujó Fase 1 server, R12 empujó
Fase 2 client activation). Repitió en fresco el gate prepush acotado —
14/14 blobs idénticos a R13-R5, focal 117/117 a la primera corrida
(280 expect() calls, idéntico al histórico), ESLint limpio, TSC
31/24 idéntico a la baseline vigente (sin diagnóstico nuevo en los 14
paths de AUTH02, sólo los 2 TS2367 preexistentes ya documentados en
`permission-prompt.tsx`), `git show --check`/`npm run build` limpios.
Confirmó Railway inequívocamente en
`amiable-rejoicing`/`TESTING` (`f37d0c49-b737-49e8-be89-a00c13734fae`,
nunca Production), sin deploy concurrente — ambos servicios `RUNNING`
en el commit padre `a1579f11` — y health prepush limpio (`/login`=200,
`/`=307, `/health`=200).

Con todos los gates en verde, ejecutó **exactamente un**
`git push origin testing-codex` sin `--force` — movimiento remoto
exactamente `a1579f1..fe0e11d`, confirmado inmediatamente después:
`HEAD=ORIGIN=fe0e11d0`, `AHEAD=0`/`BEHIND=0`. Observó únicamente (sin
`railway up`/`deploy`/`redeploy` manual) el autodeploy Git-triggered
vía polling read-only de `railway status --json` cada 15s hasta estado
terminal (~90s):

```
SERVICE=DeliGO Copy
DEPLOYMENT_ID=4e6618dc-4910-4b94-9da1-0f1d1fa60e5e (nuevo, distinto del histórico 78625067)
STATUS=SUCCESS
COMMIT_HASH=fe0e11d0f6cf94db8a28ca98595fcbe3ea59623f (confirmado desde meta.commitHash real de Railway)

SERVICE=chat en vivo
DEPLOYMENT_ID=43abe272-4fb2-474f-a55a-5d9389ead83c (nuevo, distinto del histórico 1916b7af)
STATUS=SUCCESS
COMMIT_HASH=fe0e11d0f6cf94db8a28ca98595fcbe3ea59623f
```

Ambos `commitHash` confirmados desde la metadata real de Railway —
nunca inferidos del éxito del `git push`. `chat en vivo` volvió a
autodeployar pese a que el diff de AUTH02 (14 paths, R13-R4) no toca
ningún archivo propio de ese servicio — mismo patrón ya visto en R6/
R12 (Railway dispara ambos servicios en cada push a `testing-codex`,
sin filtro por path); se observó, nunca se disparó manualmente. Logs
de ambos servicios sin `error`/excepción (DeliGO Copy: "No pending
migrations to apply", esperado, AUTH02 no toca schema; chat en vivo:
"listening on port 8080"). Health postdeploy limpio en ambos.
`AUTH02_PUSHED=SI`, `AUTH02_DEPLOYED_TESTING=SI`,
`AUTH02_DEPLOYED_COMMIT=fe0e11d0f6cf94db8a28ca98595fcbe3ea59623f`.
Cero navegador real, cero fixture manual nueva, cero mutación de
Railway, Production intacta. La certificación real de navegador
(18/18 desde cero) queda íntegramente para
`P2-T18-BLOCKER-AUTH2-R13-R7`.

---

## P2-T18-BLOCKER-AUTH2-R13-R7 — 2026-08-29

Etapa de certificación con navegador real (18/18 PASS) — sin ningún
hecho nuevo de Git/deploy. Confirmó, sólo por lectura, que el estado
seguía exactamente el de R13-R6: `HEAD=ORIGIN=fe0e11d0f6cf94db8a28ca98595fcbe3ea59623f`,
`AHEAD=0`/`BEHIND=0`, ambos servicios (`DeliGO Copy`
`4e6618dc-4910-4b94-9da1-0f1d1fa60e5e`, `chat en vivo`
`43abe272-4fb2-474f-a55a-5d9389ead83c`) `SUCCESS` en ese commit exacto
vía `railway status --json` read-only, health `/login`=200,
`/health`=200. Git final tras la etapa: idéntico, sin cambio —
`R13_R7_COMMIT=NO`, `R13_R7_PUSH=NO`, `R13_R7_DEPLOY=NO`.

---

## P2-T18-F-P1-02-REAL-BROWSER-ACCEPTANCE — 2026-08-29

Sin ningún hecho nuevo de Git/deploy — etapa de sólo aceptación con
navegador real, bloqueada por control inválido antes de llegar a
ninguna decisión sobre código. Confirmó por lectura que el estado
seguía exactamente `HEAD=ORIGIN=fe0e11d0f6cf94db8a28ca98595fcbe3ea59623f`,
`AHEAD=0`/`BEHIND=0`, ambos servicios `SUCCESS` en ese commit exacto.
`SOURCE_MUTATION=NO`, `TEST_MUTATION=NO`, `NEW_COMMIT=NO`, `PUSH=NO`,
`DEPLOY=NO`.

---

## P2-T18-F-P1-02-REAL-BROWSER-ACCEPTANCE-R1 — 2026-08-29

NO Git/deploy event. Etapa de diagnóstico puro (3 observaciones,
harness externo + navegador real + observador temporal de solo
lectura) — sin commit/push/deploy/mutación de Railway en ningún
momento. Git final idéntico a la etapa anterior:
`HEAD=ORIGIN=fe0e11d0f6cf94db8a28ca98595fcbe3ea59623f`, `AHEAD=0`/
`BEHIND=0`.

---

## Auditoría de sincronización Production vs testing-codex — 2026-08-29

```
PRODUCTION_MAIN_HEAD=9d1be1835b3cb01bbfa3090fb3401890f1e90c59 (2026-06-18, merge PR#2 desde "testing" — main no tiene ningún commit propio desde entonces)
PRODUCTION_LAST_DEPLOY_ATTEMPT_COMMIT=6ba02d8c26c15b23b5698871467ee64919d8203d (2026-06-05, branch main, status FAILED, 0 instancias activas, deploymentStopped=true)
PRODUCTION_CHAT_SERVICE_DEPLOY_HISTORY=NINGUNO (latestDeployment=null — nunca desplegado en Production)
PRODUCTION_APP_LIVE_CHECK=HTTP 404 en https://deligo.ar/, header x-railway-fallback:true (confirmado con petición real, sin deployment activo)
TESTING_CODEX_HEAD=c05525a5e0419922a484fbe6cb25c8604b8ca313 (2026-08-29)
TESTING_CODEX_AHEAD_OF_MAIN=241 commits, 673 archivos, +114686/-9661 líneas
```

Auditoría de solo lectura, solicitada por el usuario tras pausar
P2-T18. Ningún commit/push/deploy/migración/mutación de Railway en
ningún entorno. Detalle completo (schema, migraciones, variables,
matriz de relaciones entre servicios) en
`codex-reports/PRODUCTION_SYNC_AUDIT.md`. El usuario detuvo
explícitamente cualquier avance automático hacia P2-T06 tras esta
auditoría — `NEXT_REQUIRES_USER_PROMPT=SI`.

## BUSINESS-HOURS-TIMEZONE-PRODUCTION-PROMOTION-R1 — 2026-08-30

`a178140ef5167dce1b596edeb58e17cc7029beaf` se pusheó una vez a `testing-codex` y una vez como fast-forward `testing-codex:main`; no hubo merge, rebase ni force-push. Railway Production desplegó el commit en DeliGO, chat en vivo y los dos servicios auxiliares esperados; todos terminaron `SUCCESS`. Postgres no recibió cambio de configuración.

## P2-T41-TERMINAL-READ-ONLY-ACTION-AUTHORIZATION — 2026-09-10

Un solo commit `fb404a2d510998f53f305ba497b9c543ef4cee53` ("fix: enforce
terminal read-only actions") sobre `origin/testing-codex@ea9edbc2ee`,
8 archivos (5 producto + 3 test), pusheado una vez a `testing-codex`
(`ea9edbc..fb404a2`) — `main` NO tocado, verificado
`773664f8da80b2143cfd1443ed0467ace6c45a34` antes y después. Autodeploy
Git-triggered en Railway TESTING (servicio DeliGO Copy), deployment
`03774f34-75a1-493b-9bc2-0a6a7e4670bb` `SUCCESS`, `commitHash` del
deployment activo verificado vía `railway status --json` = commit
exacto pusheado. Logs de boot limpios ("No pending migrations to
apply", sin excepciones/500/fatal). `chat en vivo` no mostró evidencia
de rebuild disparado por este push (servicio separado, no aplica
"incidental same-repo autodeploy"). Production sin ningún deploy nuevo
en esta tarea.

## P2-T41-OPERATOR-CERTIFICATION-CLOSEOUT — 2026-09-10

NO Git/deploy event. Tarea puramente documental — el operador certificó
físicamente/vía browser el fix de P2-T41 ya desplegado en TESTING
(commit `fb404a2d510998f53f305ba497b9c543ef4cee53`, deployment
`03774f34-75a1-493b-9bc2-0a6a7e4670bb`, ya registrado arriba). Git
final idéntico a la entrada anterior:
`HEAD=origin/testing-codex=fb404a2d510998f53f305ba497b9c543ef4cee53`,
`origin/main=773664f8da80b2143cfd1443ed0467ace6c45a34`, sin drift, sin
commit/push/deploy nuevo. `P2_T41_STATUS=CLOSED_TESTING_CERTIFIED`,
`P2_T41_RELEASE_ELIGIBLE=SI` — promoción a main/Production NO
ejecutada en esta tarea.

## P2-T41-PROMOTION-TO-MAIN-AND-PRODUCTION — 2026-09-10

Delta real auditado `origin/main..origin/testing-codex`: exactamente 8
archivos (5 producto + 3 test), verificado byte a byte idéntico al
patch propio del commit `fb404a2` — ningún trabajo ajeno. Release
commit `bb17c7dd1eb9b8f4cb94d03de834019baf182987` vía `git commit-tree`
(mismo patrón de las 6 promociones anteriores), `tree=testing-codex@fb404a2`
(=`0070fcf64dfb33eadca98ff365d03f3956fd8bf2`, verificado byte-igual),
`parent=origin/main@773664f8da80b2143cfd1443ed0467ace6c45a34`, mensaje
"release: promote certified p2-t41 checkpoint" con trailers
`Source-Head`/`Source-Main-Parent`. Push fast-forward por SHA exacto a
`origin/main` (sin force) — `origin/testing-codex` sin cambios
(`fb404a2d510998f53f305ba497b9c543ef4cee53`, verificado antes y
después). Autodeploy Git-triggered SUCCESS en el PRIMER intento en
ambos servicios relevantes: DeliGO Production (deployment
`cd8f207e-6e23-4c7b-aca7-a6188e4eab52`) y chat en vivo (redeploy
incidental por compartir repo `LeoCampos2504/DeliGO`, deployment
`2f799d4b-df32-4ebf-9523-881a2a10032d`) — `commitHash` de ambos
verificado exacto (`bb17c7dd1eb9b8f4cb94d03de834019baf182987`) vía
`railway status --json`. Logs limpios: "30 migrations found... No
pending migrations to apply", boot de Next.js/bun sin excepciones,
chat-service "listening on port 8080" sin errores. Smoke no-mutante
4/4 PASS contra `https://deligo.ar` y el chat-service real (raíz,
panel Terminal sin sesión, ocupación inexistente, health del chat) —
nunca se ejecutó `POST` de cancelar pedido ni cerrar cuenta contra
Production, nunca se fabricó una sesión. Tag anotado
`p2-t41-stable-2026-09-10` -> `bb17c7d`, creado y pusheado sólo
DESPUÉS de confirmar deploy SUCCESS + commit match + smoke PASS.
`P2_T41_STATUS=CLOSED_PRODUCTION_CHECKPOINTED`. `P2-T42` preservada
`READY_FUTURE`, no incluida en este release
(`P2_T42_INCLUDED_IN_RELEASE=NO`). `PUBLIC_RELEASE_AUTHORIZED=NO` —
checkpoint técnico, no lanzamiento público.

## P2-T42-PYR-EMPLOYEE-TERMINAL-ORDER-WORKFLOW-PARITY — 2026-09-10

Un solo commit `eb2af3a598bf4e91ccd48b06092fb892a7ac0f9b` ("fix: align
pyr order workflow") sobre `origin/testing-codex@fb404a2d`, 19 archivos
(17 producto + 2 test; incluye 2 endpoints nuevos —
`.../pedidos/[id]/{aceptar,buscar-repartidor}` — y 1 retirado —
`.../pedidos/[id]/en-camino`), pusheado una vez a `testing-codex`
(`fb404a2..eb2af3a`) — `main` NO tocado, verificado
`bb17c7dd1eb9b8f4cb94d03de834019baf182987` antes y después. Autodeploy
Git-triggered SUCCESS en el PRIMER intento en ambos servicios
relevantes: DeliGO Copy TESTING (deployment
`d379ff8e-ec92-4727-868a-4969c4e36586`) y chat en vivo (redeploy
incidental por compartir repo, deployment
`b354b63d-c32e-4f4b-be6d-f019e6ae2317`) — `commitHash` de ambos
verificado exacto vía `railway status --json`. Logs de boot limpios
("No pending migrations to apply", sin excepciones/500/fatal en
ninguno de los dos). `P2_T42_STATUS=WAITING_FOR_OPERATOR_PHYSICAL_OR_
BROWSER_CERTIFICATION` (cambia orden visual, botones y estados
visibles en ambas superficies PyR — no se declara certificado sin
control manual). `P2_T41_STATUS=CLOSED_PRODUCTION_CHECKPOINTED` sin
cambios, no reabierto. Production sin ningún deploy nuevo en esta
tarea.

## P2-T02-B1-REPARTIDOR-PWA-POST-LOGIN-ROUTING — 2026-09-10

Un solo commit `489528ca4ba315cd0873e4b270fcdf0b4e3094cd` ("fix: keep
repartidor login in delivery pwa") sobre
`origin/testing-codex@eb2af3a`, 3 archivos (2 producto + 1 test),
pusheado una vez a `testing-codex` (`eb2af3a..489528c`) — `main` NO
tocado, verificado `bb17c7dd1eb9b8f4cb94d03de834019baf182987` antes y
después. Autodeploy Git-triggered SUCCESS en el PRIMER intento en ambos
servicios relevantes: DeliGO Copy TESTING (deployment
`27bd08e3-6cb9-40f7-9c66-823ba10c9507`) y chat en vivo (redeploy
incidental por compartir repo, deployment
`dce0d06c-cc6d-47cd-bcaa-ad443d3206ef`) — `commitHash` de ambos
verificado exacto vía `railway status --json`. Logs de boot limpios
("No pending migrations to apply", sin excepciones/500/fatal). Smoke
no-mutante `GET /repartidor -> 200`. `P2_T02_B1_STATUS=WAITING_FOR_
OPERATOR_PHYSICAL_CERTIFICATION` — bloqueaba la certificación física
GPS de P2-T02 (sesión en curso); requiere checklist Android del
operador (A-D) antes de retomar las 10 fases GPS. Production sin
ningún deploy nuevo en esta tarea.

P2-T46-R1: rama `work/p2-t46-r1` basada en `origin/testing-codex@bb228ee43c89073a4355e6a012bb9aeaf3669dcb`; commit/deploy Testing pendientes. Production intacta.

## P2-T46-R3 — operator certification closeout — 2026-09-11

Tarea documental sin evento Git/deploy. La certificación física queda anclada
al deployment Testing `fbdf45b6-9961-4549-9cb2-a68016173862`, commit
`c3da04ef84dbd183956e78691a3b3da0f5dc2f68`. El descendiente actual
`c826e796d33de5d00f8efddf4fa258fb86587c6` sólo documenta evidencia y no cambia
el comportamiento T46. No hubo commit, push, deploy ni promoción a Production.

## P2-T46-R4 — curated Production promotion and checkpoint — 2026-09-11

Release branch `release/p2-t46-curated` nació de
`origin/main@946f8c2404df8be6a1e7252f3d7d2ba520d337f8` y produjo el commit
`ff4cc2f875dbf67f7bdfc0229104d8c3c6c08763`. Se hizo push fast-forward a
`main`, sin force ni history rewrite. Railway Production/DeliGO desplegó ese
commit como `f700ca0f-64e1-4bd1-a027-b14284523de9`, aplicó la migración T46 y
quedó SUCCESS/RUNNING. Se creó y verificó el tag anotado
`p2-t46-stable-2026-09-11`, objeto `7502b3c1e98131535dc03dd25a2e4a01a65d144d`,
peeled `ff4cc2f875dbf67f7bdfc0229104d8c3c6c08763`. El tag T48 anterior no se
movió. Production no fue promovida con ningún otro feature.

## P2-T43-R3 — Testing operator certification closeout — 2026-09-12

R3 fue documentation-only sobre el runtime R2 de Testing. El commit funcional
R2 `401fa5676607298f3b0ccf2eae0618cecac3b766` y el deployment Testing
`c09f5a6c-4261-4a76-b446-2c6aab4fe393` permanecen como autoridad de ejecución;
la recertificación física del operador fue PASS.

`PRODUCT_FILES_CHANGED=0`, `TEST_FILES_CHANGED=0`, `PRISMA_FILES_CHANGED=0`,
`MIGRATION_FILES_CHANGED=0`, `FUNCTIONAL_TREE_CHANGED=NO`.
El commit y push de R3 se limita a documentación hacia `testing-codex`.
`main`, el checkpoint `p2-t46-stable-2026-09-11` y Production no se tocan.

El commit documental `a8a0fd157ee183cb56193fba6b41f032c9479ba1` se pusheó con
éxito a `testing-codex`, que quedó en ese SHA. El autodeploy DeliGO Copy
Testing `5c1c57b6-f008-4e6f-a626-834d9e5ce9ca` terminó `SUCCESS/RUNNING` con
match exacto de commit; sus logs confirmaron `No pending migrations to apply`
(`TESTING_PENDING_MIGRATIONS=0`, `TESTING_DB_ERRORS=0`). No hubo deploy manual,
push a main ni cambio en Production.

## P2-T02-R5A/R5B — safe-area implementation and operator closeout (2026-09-12)

R5A fue implementada en `ee7eea740aecfd70bc0718601a7fd077a015df98` y pusheada
únicamente a `testing-codex`. El autodeploy funcional de DeliGO Copy
`50e7649e-aa79-44f9-a860-214a713049bf` terminó `SUCCESS/RUNNING` con match exacto
de commit; logs: `No pending migrations to apply`, sin errores DB.

R5B fue documentation-only, con cierre físico reportado por el operador en
iPhone y smoke Android. El commit documental se pusheó únicamente a
`testing-codex`; su autodeploy DeliGO Copy
`adfe6a8f-c37c-4965-8fb5-cd33d1d3c7a6` terminó `SUCCESS/RUNNING` con commit
`e024e9698bb0f2a813587da301aef071486ee852`, sin migraciones pendientes ni
errores DB. No hubo deploy manual, push a main ni cambio en Production.

## P2-T23-R1 — client interpolation Testing deployment — 2026-09-13

El commit funcional `2f4c8d1d8392668dfd3f89602b1e06a2297519bc` se publicó sólo
en `testing-codex`, desde `e79ec0c8af97ac41622db72e7334a1ff8917d98d`. El
autodeploy de DeliGO Copy TESTING
(`6da4b52c-8886-4d52-b31a-ba2e0ba21311`) terminó `SUCCESS/RUNNING` con match
exacto de commit. Los logs confirmaron `No pending migrations to apply` y no
reportaron errores DB. `origin/main` permaneció en
`ff4cc2f875dbf67f7bdfc0229104d8c3c6c08763`; no hubo push a main, deploy manual,
migración ni cambio de Production.

## P2-T40-R1 — secure push session reconciliation Testing deployment — 2026-09-20

El commit funcional `1fc6edc5ca661050271a3c5a3ba64fda606cf919` se publicó
sólo en `testing-codex` (`origin/testing-codex` avanzó de `e859bac839bddf4d69b7fba5aaa6f7c2e55d59cf`
a `1fc6edc5ca661050271a3c5a3ba64fda606cf919`, fast-forward). El autodeploy de
la única service de TESTING (`fe92d8fe-a378-4fab-829d-38d5f4b284d5`) terminó
`SUCCESS` con match exacto de commit, confirmado dos veces
(`railway deployment list --json` y `railway status --json`). Logs:
`33 migrations found`, `No pending migrations to apply` (sin migración
nueva — T40-R1 no tiene cambio de schema), servidor `Ready in 54ms`, cero
línea de error/exception/fatal/500/unhandled. `origin/main` permaneció sin
tocar en `ff4cc2f875dbf67f7bdfc0229104d8c3c6c08763`; no hubo deploy manual,
push a main ni cambio en Production. Pendiente: provisionar
`PUSH_OWNER_HANDOFF_SECRET` en Railway TESTING (el mecanismo de limpieza
queda fail-open/inerte hasta entonces, nunca bloqueante). Ver
`codex-reports/P2_T40_R1_SECURE_PUSH_SESSION_RECONCILIATION.md`.

## P2-T40-R2 — CASE G same-family stale binding fix — 2026-09-21

El commit funcional `2e0ee2b97a4cf1fcf5684f5cde7ef4118616b3c2` se publicó
sólo en `testing-codex` (`aa98d41..2e0ee2b`, fast-forward). El autodeploy
(`1bcbc61e-6304-48e8-9b1b-4ba6d00a278e`) terminó `SUCCESS` con match exacto
de commit. Logs: `No pending migrations to apply` (sin migración — el fix
es un cambio de constante TTL + telemetría, cero schema), servidor
`Ready in 88ms`, cero error/exception/fatal/500/unhandled.
`PUSH_OWNER_HANDOFF_SECRET` confirmado presente en TESTING (conteo vía
`railway variables --kv`, valor nunca impreso). `origin/main` permaneció
sin tocar en `ff4cc2f875dbf67f7bdfc0229104d8c3c6c08763`. Corrige la
certificación física CASE G (fuga cross-account same-family sin logout) —
ver `codex-reports/P2_T40_R2_CASE_G_SAME_FAMILY_STALE_BINDING_FIX.md`.
`RELEASE_ELIGIBLE=NO`, recertificación física pendiente empezando por
CASE G.

## P2-T40-R3 — CASE G real root cause (legacy union target) fix — 2026-09-21

El commit funcional `fa4408dd855675365b9b0c90f4b75ed34ce0eb6e` se publicó
sólo en `testing-codex` (`ab625ca..fa4408d`, fast-forward). El autodeploy
(`de1349d9-1f06-43ce-9984-49161554dbdf`) terminó `SUCCESS` con match
exacto de commit. Logs: `No pending migrations to apply` (sin
migración — el fix reutiliza un campo legacy ya existente, cero schema),
servidor `Ready in 59ms`, cero error/exception/fatal/500/unhandled.
`PUSH_OWNER_HANDOFF_SECRET` confirmado presente en TESTING. `origin/main`
permaneció sin tocar en `ff4cc2f875dbf67f7bdfc0229104d8c3c6c08763`.
R2's TTL fix quedó demostrado insuficiente por una recertificación física
inmediata; R3 leyó telemetría de runtime real (nunca inferencia) y
encontró la causa raíz verdadera: el resolver real de envío de Push
(`resolveCorePushTargetsFromNormalized`) hace UNION normalizado+legacy por
diseño (P2-T05 Stage4) — R1/R2 sólo limpiaban la tabla normalizada,
dejando el campo legacy per-modelo del owner stale como target vivo
indefinidamente. Ver
`codex-reports/P2_T40_R3_CASE_G_LEGACY_UNION_TARGET_REAL_ROOT_CAUSE.md`.
`RELEASE_ELIGIBLE=NO`, recertificación física pendiente empezando de
nuevo por CASE G.

## Bloque local dev/local-f4c + F4-C0…C5 — integración y despliegue TESTING — 2026-11-12 (2026-11-13 UTC)

Autorizado por el operador (commits locales, push fast-forward sólo a `origin/testing-codex`, despliegue sólo de
Railway TESTING; Production fuera de alcance). Push `941a915..4fb875e` (`4fb875e0542d51ed9ea6d7bc04f7a32eb846e6ed`,
10 commits, sin merges ni force push). `941a915` ya estaba en `testing-codex` desde el 2026-11-10 pero Railway no lo
había desplegado (facturación). Autodeploy de DeliGO Copy / TESTING `f6984654-adf5-4eb2-9cf7-d7b2d75809d9` `SUCCESS`
con `commitHash` exacto; pre-deploy `prisma migrate deploy`: 53 migraciones, aplicadas exactamente
`20261106120000_f4_c3_sale_exchange_schema`, `20261109120000_f4_c4_sale_exchange_service` y
`20261110120000_f4_c5_commercial_attempt_claims`; `Ready`; 0 líneas de error en build y deploy. CI `43354490537`
SUCCESS (intento 1). Smokes `/login` 200, `/` 307, `/api/negocios` 200, APIs de Caja sin sesión 401/403, chat `/health`
200. chat en vivo y Review Moderation Expiry redesplegados con `4fb875e`; DeliGO Mesa Occupancy Cron siguió en
`2bc0a93`. `origin/main` y todos los servicios de production siguen en `42ca500`. Certificación funcional autenticada
en TESTING pendiente; F4-C6 NO cerrada.

## R1 (auditoría transaccional) + nombres visibles — integración y despliegue TESTING — 2026-11-13 (21:04 UTC)

Autorizado por el operador (commit local, push fast-forward sólo a `origin/testing-codex`, despliegue sólo de TESTING).
Commit `429412384567efc0ec62bcff4b9417c99e03f210` (19 archivos, padre `4fb875e`); push `4fb875e..4294123` sin force push.
Autodeploy DeliGO Copy / TESTING `9e87ddf8-eeb3-456b-acbb-7c6b61051998` `SUCCESS` con `commitHash` exacto; `No pending
migrations to apply` (53); `Ready`; 0 líneas de error en build y deploy. CI `43507352040` SUCCESS (intento 1). Smokes:
`/login` 200, `/` 307, `/api/negocios` 200, rutas de Caja sin sesión 401/403, chat `/health` 200. Verificación R1 de sólo
lectura y corrida mínima `r1` (2026-11-18 00:49 UTC): 5/5 operaciones con auditoría en la misma transacción (xmin).
`origin/main` y todos los servicios de production siguen en `42ca500` con los mismos IDs de despliegue.

## F10-C1 (egresos de Caja C1a + C1b + C1c) — integración y despliegue TESTING — 2026-11-18 (19:07 UTC)

Autorizado por el operador (commits locales, push fast-forward sólo a `origin/testing-codex`, despliegue sólo de
Railway TESTING; Production fuera de alcance). Respaldo previo ejecutado por el operador (la sesión no lee
credenciales de TESTING): `C:\Leo Campos\Trabajo\deligo-testing-backups\deligo-testing-pre-f10-c1-20261118T190358Z.dump`,
1.284.430 bytes, SHA-256 `e2549d96d1231ce290d9e3775df78f74e4c0bdad0b96448f01fc7176c40b1e2c` (re-verificado por la sesión:
PGDMP, `pg_restore --list` 18.6 OK, 68 tablas con datos, sin objetos de egresos); 53 migraciones, 0 fallidas; turno
antiguo `cmw2sjtoj002do40aqaq0i1hu` ABIERTO, huella `85721fc4117779fa64b353669895e4e0`.
Commits `4575857` (motor/API/migraciones/integración), `ae6a3df` (interfaces), `bfaba2a` (CI); push
`4294123..bfaba2a` (`bfaba2ae3cfef4820c14b1fef5ce9144e277bdac`) sin merges ni force push; runner QA, generados y docs
fuera. Autodeploy DeliGO Copy / TESTING `db49cadf-aa1e-418a-b20e-9d916c05519e` `SUCCESS` con `commitHash` exacto;
pre-deploy `prisma migrate deploy`: 55 migraciones, aplicadas exactamente `20261118120000_f10_c1a_cash_outflows` y
`20261118150000_f10_c1c_block_post_close_compensation`, «All migrations have been successfully applied»; `Ready`;
0 errores en build y deploy. chat en vivo `c99e6b9f`, Review Moderation Expiry `f325282f` y Mesa Occupancy Cron
`ade2a6ee` también `SUCCESS` en `bfaba2a`. CI `44377138529` SUCCESS (intento 1; 44 pasos, incluidas las suites F10-C1
sobre PostgreSQL 16 y el build). Smokes: `/login` 200, `/` 307, `/api/negocios` 200, rutas de egresos del dueño y del
cajero sin sesión 401 (GET y POST), chat `/health` 200. Production: DeliGO `ccc2184a`, chat `898bf9d9`, Review
Moderation Expiry `d22d6077`, Mesa Cron `861b79f1`, todos `SUCCESS` en `42ca500`, idénticos a antes; `origin/main`
`42ca500`. Certificación F10-C3 **no** ejecutada (pendiente `c3-foto` y luego `c3` + reconciliación SQL).
Certificación F10-C3 (2026-11-19 17:34–17:35 UTC, sin despliegues nuevos): batería 14 PASS / 0 FAIL / 1 NOT_RUN
deliberado + reconciliación SQL PASS sobre `bfaba2a`; Production idéntico (`42ca500`). F10-C1 `CLOSED_TESTING_CERTIFIED`.

### 2026-11-23 — Integración compras/catálogo en Railway TESTING (`e6224a48`)

Fast-forward normal `bfaba2a..e6224a4` (`e6224a486a40dd0f3803cab180d880fb4a46d729`) de `testing-codex` (sin force push,
sin merges); commits `0473657b` (integración: F5-A, F10-C2a/b/c, pagos E1–E3, catálogo para negocios reales) y
`e6224a48` (contrato estático F10-B0). Previo: verificación de sólo lectura PASS (despliegue anterior `bfaba2a` SUCCESS,
55 migraciones, checksums históricos documentados de F10-B0 y F10-B2.2-F, función del fondo = migración correctiva) y
respaldo `deligo-testing-pre-integracion-20261123T181444Z.dump` (1.325.628 bytes, SHA-256
`8f7902110e5aecb5f342cba2d54c662ee730a80f5ff2efb62e0dd1556721989d`). CI `45226147425` (rama) y `45243094274`
(`testing-codex`) SUCCESS, 52/52 pasos con next build.
Railway TESTING (verificado por el operador en el panel): **DeliGO Copy SUCCESS, online, Ready**; pre-deploy
`prisma migrate deploy` aplicó las 14 migraciones `20261119180000_f5a_suppliers_ledger` … `20261121200000_catalogo_importacion_productos`,
«All migrations have been successfully applied». chat en vivo SUCCESS, DeliGO Mesa Occupancy Cron SUCCESS, Postgres online.
**Review Moderation Expiry FAILED en el build** (Next.js/Turbopack: `Module not found: Can't resolve
'@vercel/turbopack-next/internal/font/google/font'` al resolver Nunito de `next/font/google`): el lote no cambió
`src/app/layout.tsx`, la configuración de Next, `package.json`, el lockfile ni `scripts/expire-review-moderation.ts`, y el
mismo commit compiló en DeliGO Copy y en CI → diagnóstico: fallo transitorio de descarga de Google Fonts en ese build;
el servicio conserva su despliegue anterior. GitHub deployment `8008022067` (agrupa el entorno) = failure por ese servicio.
Smokes sin sesión: `/login` 200; páginas nuevas `/negocio/importar-productos`, `/operaciones/mi-panel/paola-vinal/productos/importar`
y `…/etiquetas` 200 (inexistente 404); rutas nuevas del dueño 401 «Se requiere autenticación de negocio»; operativas 401
`sin_sesion`; `/api/negocios` 200; ningún 500. Production sin cambios (`origin/main` `42ca500`).
Verificación SQL posterior de sólo lectura (`testing-ejecutar-post-integracion.ps1`, operador): `69|0|0|14`,
**VEREDICTO: PASS** — 69 migraciones registradas, 0 incompletas, 0 revertidas, las 14 nuevas aplicadas con el checksum del
repositorio, tablas nuevas presentes y función del fondo sin cambios; commit desplegado `e6224a486a40dd0f3803cab180d880fb4a46d729`.
**Integración técnica de DeliGO Copy en TESTING: COMPLETADA. Certificación funcional: PENDIENTE** (pruebas manuales por bloques).
PENDIENTE SEPARADO: build fallido de Review Moderation Expiry (fuente Google, probable transitorio); redeploy de ese servicio
sólo con autorización del operador.

### 2026-11-24 — BUG-001 / BUG-002 en Railway TESTING (`1c68007f`)

Rama `codex/fix-identidad-ocupacion` desde `e6224a48` (push normal): `dd23ac1e` fix(identidad) BUG-001 regla única de
identidad visible de empleados vinculados · `3c13cbf5` fix(salon) BUG-002 ocupación de mesa con sesiones simultáneas ·
`e77dc890` ci(bug-001-002) rama solo-CI + suites + typecheck de los archivos nuevos · `1c68007f` test(f10-b2-1)
expectativa del responsable vinculado (regla BUG-001). Sin migraciones ni cambios de esquema.
CI: `45336236016` (e77dc890) FAILURE — `f10-b2-1-turnos:1189` esperaba `Empleado.nombre` del responsable vinculado
(consecuencia directa de la regla aprobada, suite no incluida en la regresión local); corregida en `1c68007f` (local 44/44).
CI `45336755300` (1c68007f) **SUCCESS 59/59** (incluye `next build`).
Integración: `testing-codex` `e6224a48..1c68007f` fast-forward normal (4 commits, sin merges ni force push).
Railway TESTING (verificado por Railway CLI, sólo metadatos): **DeliGO Copy `6fb22207-e7c2-40e0-9873-2b615ac66418`
SUCCESS, activo, commitHash `1c68007f5c9bbf8c9c4c81282f673ac6833cae07` exacto**; pre-deploy Prisma «69 migrations found …
No pending migrations to apply»; logs desde 06:00 UTC sin errores relacionados (sólo avisos benignos de npm y del cartel de
actualización de Prisma) y 0 respuestas HTTP ≥ 400. chat en vivo, DeliGO Mesa Occupancy Cron y **Review Moderation Expiry**
SUCCESS en `1c68007f` (el build fallido de `e6224a48` queda superado por este despliegue). Despliegue anterior de DeliGO Copy:
`628c9377-2f58-435f-83f6-6c25ba428b67` (`e6224a48`).
Production sin cambios (`origin/main` `42ca5005`). Certificación funcional de BUG-001/002: PENDIENTE (operador en TESTING).
**Verificación funcional (operador, 2026-11-25): 8/8 APROBADAS en TESTING sobre `1c68007f`** — BUG-001 y BUG-002
funcionalmente verificados dentro de su alcance original (incluida la ocupación con ambas sesiones abiertas). Hallazgo
fuera de alcance registrado como BUG-003 (vista pública de la mesa). Production sin cambios (`42ca5005`).

### 2026-11-25 — BUG-003 + documentación en la rama de correcciones (`62c6748d`) — CI FALLIDO por prueba frágil, NO integrado

Commits `4fba5341` fix(publico) BUG-003 y `62c6748d` docs (sobre `1c68007f`), push normal de
`codex/fix-identidad-ocupacion`. CI `45550873390` **FAILURE** (53/60): `f10-b1-cashier.integration.test.ts:349` exige que la
respuesta no contenga la subcadena «1200» (el costo de un producto) y la contenía DENTRO del id aleatorio de otro producto
(`cmwvntv12002h1qyv…` → «…v1200 2h…»). No hay costo expuesto; fragilidad preexistente de la aserción, sin relación con
BUG-003 (esa suite pasó en el CI `45336755300`). Según el procedimiento, **no se integró**: `testing-codex` sigue en
`1c68007f`, TESTING sin cambios, Production `42ca5005`.

### 2026-11-25 — BUG-003 en Railway TESTING (`327d6c73`)

Corrección autorizada de la aserción frágil: `327d6c73` test(f10-b1) — la protección de costos del cajero recorre TODA la
respuesta JSON (claves de costo/descuento en cualquier nivel y valores completos del costo), sin falsos positivos por ids;
sin cambios en el código de Caja. CI `45551554973` **SUCCESS 60/60** (incluye `f10-b1-cashier` y
`bug003-superficies-publicas`). Integración: `testing-codex` `1c68007f..327d6c73` fast-forward normal (3 commits:
`4fba5341` BUG-003, `62c6748d` docs, `327d6c73` test), sin merges ni force push.
Railway TESTING (CLI, sólo metadatos): **DeliGO Copy `8ac0f58f-ebc4-4529-a31f-7e3654959bb5` SUCCESS, activo, commitHash
`327d6c739a55e2f6b5da89f1ec125a24013eb345` exacto**; «69 migrations found … No pending migrations to apply»; «Ready in 92ms»;
logs sin errores relacionados (sólo el cartel de actualización de Prisma) y 0 respuestas HTTP ≥ 400. chat en vivo y Review
Moderation Expiry SUCCESS en `327d6c73`; DeliGO Mesa Occupancy Cron SKIPPED (sin cambios para ese servicio; sigue en
`1c68007f`). Production sin cambios (`42ca5005`). Verificación funcional de BUG-003: PENDIENTE (operador).
**Verificación funcional (operador, 2026-11-25): BUG-003A y BUG-003B 4/4 APROBADAS en TESTING sobre `327d6c73`** —
presentación pública del mozo, protección frente a anónimos, aislamiento entre negocios y acceso por código del mozo.
Production sin cambios (`42ca5005`).

### 2026-11-25 — Certificación manual del Bloque 1 en TESTING (`327d6c73`) — sin despliegues

Sin commits, push ni despliegues: registro de certificación sobre el despliegue vigente de DeliGO Copy
(`8ac0f58f-ebc4-4529-a31f-7e3654959bb5`, commit `327d6c73`). Bloque 1 `M11240504` **CERTIFICADO** (operador 15/15,
verificación interna 12/12, auditoría de ChatGPT). Evidencias: ZIP FALLIDO original `68d89011…aa2ab` (desviación de
procedimiento en E4, conciliada por id exacto) y ZIP definitivo APROBADO `0da1488e…1da61`. Production sin cambios (`42ca5005`).

### 2026-11-25 — Certificación manual del Bloque 2 en TESTING (`327d6c73`) — sin despliegues

Sin commits, push ni despliegues: registro de certificación sobre DeliGO Copy `8ac0f58f-ebc4-4529-a31f-7e3654959bb5`
(commit `327d6c73`). Bloque 2 `M11250631` **CERTIFICADO** (operador 21/21, verificación interna 13/13, auditoría de ChatGPT).
Evidencias: ZIP INCOMPLETO `cffd60d4…` (seis 401 posteriores a las pruebas, conciliados por registro exacto) y ZIP
definitivo APROBADO `a995816a…0e5d`. Production sin cambios (`42ca5005`).

## Historial de `main` conservado en la integración T5 (RC1, hasta 2026-09-21) — HISTÓRICO, NO VIGENTE

Contenido que sólo existía en `main` (Production) al integrarlo en `codex/release-candidata`. Se conserva literal
como antecedente; el estado vigente es el de las secciones anteriores de este documento.

```text
## P2-T39-R3 — SuperAdmin Web Push delivery (2026-09-21)

TESTING_MIGRATIONS=1_APPLIED (20260921120000_add_superadmin_push_owner — additive ALTER TYPE ... ADD VALUE, no backfill)
TESTING_BOOT_HEALTH=PASS (Ready in 67ms, cero errores/excepciones en logs)

ORIGIN_MAIN=ff4cc2f875dbf67f7bdfc0229104d8c3c6c08763 (sin cambio)
```
