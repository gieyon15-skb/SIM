-- Simple key/value settings kept in the shop's own database (never in the code repository).
CREATE TABLE app_settings (
  key   text PRIMARY KEY,
  value text
);
