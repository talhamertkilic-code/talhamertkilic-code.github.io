-- `invitations` was created with a touch trigger for a column it does not have.
--
-- The migration applied cleanly: CREATE TRIGGER does not check what the function
-- body will touch, and app.touch_updated_at assigns NEW.updated_at without the
-- planner ever seeing the table. db:audit passed too. It surfaced on the first
-- real UPDATE - revoking an invitation - as
-- `column "updated_at" of relation "invitations" does not exist`.
--
-- Worth stating plainly because the class matters more than the instance: a
-- trigger referencing a missing column is invisible to every check we run and
-- fails only when the row is written. The audit gained a check for exactly this
-- in the same commit.

ALTER TABLE invitations
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
