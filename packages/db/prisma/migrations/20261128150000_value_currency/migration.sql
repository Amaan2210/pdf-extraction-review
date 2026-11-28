-- Money keeps its currency as the document writes it ("$", "€", "EUR"), read
-- from the quote. A correction keeps the currency the reviewer typed, if any.
ALTER TABLE "extracted_values" ADD COLUMN "currency" TEXT;
ALTER TABLE "reviews" ADD COLUMN "correctedCurrency" TEXT;

-- Amounts saved before this change: take the one sign in the quote.
-- A quote with no sign, or with more than one, stays null (shown with no sign).
UPDATE "extracted_values" SET "currency" = CASE
    WHEN "quote" LIKE '%$%' AND "quote" NOT LIKE '%€%' AND "quote" NOT LIKE '%£%' THEN '$'
    WHEN "quote" LIKE '%€%' AND "quote" NOT LIKE '%$%' AND "quote" NOT LIKE '%£%' THEN '€'
    WHEN "quote" LIKE '%£%' AND "quote" NOT LIKE '%$%' AND "quote" NOT LIKE '%€%' THEN '£'
  END
  WHERE "fieldType" = 'money' AND "value" IS NOT NULL;
