-- "Carried over" becomes its own column, so the link to the source review
-- can be kept as history after the reviewer acts on the value again.
ALTER TABLE "reviews" ADD COLUMN "carriedOver" BOOLEAN NOT NULL DEFAULT false;

-- Reviews that were carried over before this change.
UPDATE "reviews" SET "carriedOver" = true WHERE "carriedFromReviewId" IS NOT NULL;
