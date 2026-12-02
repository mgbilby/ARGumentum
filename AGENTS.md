# AGENTS.md

For commits, only use mgbilby as author and 21131327+mgbilby@users.noreply.github.com, --no-verify, no co-authors.
Do not use Mistral/Vibe as authors or co-authors.
Use mistral-dev as the sole development branch. Do not create any "vibe/" branches.
After every commit on mistral-dev, keep main in sync: fast-forward main to
mistral-dev and push both (owner instruction, ongoing).
Do not create any PRs or Issues. Ever.
These rules apply to the private mgbplusllms development repos only. They do
not apply to public production repos under mgbilby, where agents have no
direct push access.
After cloning, run `tools/setup-hooks.sh` once: it wires hooks/pre-push, which
enforces the commit-identity rules at push time (not bypassable with --no-verify).
