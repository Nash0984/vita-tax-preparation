# Contributing

Thank you for your interest in contributing to VITA Tax Preparation.

## Development Environment

- **Node.js:** 26 (see `.nvmrc`)
- **Package manager:** `pnpm@10.28.0`

Install dependencies and run verification before opening a pull request:

```bash
pnpm install --frozen-lockfile
./scripts/verify.sh
```

## Tax Accuracy and Privacy Standards

- Never commit or include real taxpayer personally identifiable information (PII), Social Security numbers, ITINs, bank account numbers, or live tax return records in code, fixtures, tests, issues, or pull requests. Use clearly synthetic test households only.
- Cite primary IRS publications, Internal Revenue Code sections, or state tax authority instructions when modifying tax calculation or eligibility logic.

## Pull Request Process

1. Create a feature or fix branch off `main`.
2. Keep changes focused and ensure `./scripts/verify.sh` passes locally.
3. Open a pull request against `main` for maintainer review.
