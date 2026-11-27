-- A third kind of gap: the quote passed, but Claude's value does not fit the
-- field's type (for example a date of "next Tuesday").
ALTER TYPE "GapKind" ADD VALUE 'invalid_value';
