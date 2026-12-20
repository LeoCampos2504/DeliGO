// ============================================
// LEGAL-TERMS-ACCEPTANCE-VERSIONING-R1 — version source of truth
// ============================================
// Server-authoritative identifiers for the Terms/Privacy documents a user
// accepted. Never derived from client input, never parsed from the legal
// copy's rendered text at runtime — a plain constant is the only source of
// truth, matching the "Última actualización" line shown for each document in
// src/components/shared/legal-content.tsx: Septiembre 2026 for
// TermsContent() and Diciembre 2026 for PrivacyContent().
//
// LEGAL-PAGINAS-PUBLICAS (2026-12): only the Privacy Policy changed (Google
// account identifier, device identifier, password hashing, contact address),
// so only CURRENT_PRIVACY_VERSION moved. Existing LegalAcceptance rows keep
// the version each user actually accepted; nothing re-records an acceptance.
// They are independent identifiers and may diverge whenever either document changes
// on its own schedule; update ONLY the constant(s) for the document(s) that
// actually changed, and bump src/components/shared/legal-content.tsx's own
// "Última actualización" line for that document at the same time.
export const CURRENT_TERMS_VERSION = "2026-09"
export const CURRENT_PRIVACY_VERSION = "2026-12"
