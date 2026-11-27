-- Document type and field type become database enums, so the database itself
-- refuses a value that is not in fixtures/expected-fields.json.
-- Existing rows are converted in place (USING), so nothing is lost.

CREATE TYPE "DocumentType" AS ENUM ('invoice', 'lease', 'market_report');
CREATE TYPE "FieldType" AS ENUM ('string', 'date', 'money', 'number', 'percent');

ALTER TABLE "documents" ALTER COLUMN "type" TYPE "DocumentType" USING "type"::"DocumentType";
ALTER TABLE "extracted_values" ALTER COLUMN "fieldType" TYPE "FieldType" USING "fieldType"::"FieldType";
