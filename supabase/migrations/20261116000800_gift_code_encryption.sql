-- Kudos review fixes (F29): gift-card codes and reward links are encrypted at rest by the app
-- (AES-256-GCM, server-only KUDOS_GIFT_CODE_KEY; stored as enc:v1:<iv>:<ciphertext>:<tag>). Repo
-- file only: apply it by hand when Avi says so (see the README). Safe to run more than once;
-- keeps every row (older plain-text codes still read).
--
-- The only database change: an encrypted code is longer than the code typed (the app still caps
-- what's typed at 500 characters), so the stored value may be up to 2,000.

alter table public.redemption_codes drop constraint if exists redemption_codes_code_check;
alter table public.redemption_codes
  add constraint redemption_codes_code_check check (char_length(btrim(code)) between 1 and 2000);

comment on column public.redemption_codes.code is
  'The gift card code or reward link: enc:v1:… when KUDOS_GIFT_CODE_KEY is set (decrypted by the app only), plain text before that.';
