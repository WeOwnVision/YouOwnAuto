# Türkiye · Sample listings (synthetic)

Source: CarProof CP-DATA-01, `car-proof/datasets/listings-tr/`. These 300 fictional
classifieds-style listings and their labels are synthetic. The TRY amounts are
illustrative, not market prices or real offers. No ads were scraped.

`npm run build:listing-refs` joins `listings.jsonl` and `labels.jsonl` by `id`.
The Guide imports only the generated `../listing-refs.js` summaries and example
seller questions. The raw files are build inputs. No vehicle records are needed.
