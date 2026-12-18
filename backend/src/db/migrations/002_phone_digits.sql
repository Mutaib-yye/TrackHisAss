-- Some courier pages (ID Express) show a parcel only after the visitor types the last 4 digits of the recipient's or
-- sender's phone. The owner supplies them per shipment; only 4 digits are kept, and the API never returns them.
ALTER TABLE shipments ADD COLUMN IF NOT EXISTS phone_last4 text CHECK (phone_last4 IS NULL OR phone_last4 ~ '^[0-9]{4}$');
