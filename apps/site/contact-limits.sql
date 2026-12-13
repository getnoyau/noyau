-- Database of the contact form (Pages binding CONTACT_DB): one counter per sender and one for the whole form.
CREATE TABLE IF NOT EXISTS contact_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  window_start INTEGER NOT NULL
);
