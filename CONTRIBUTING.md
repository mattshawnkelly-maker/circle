# Contributing

Thanks for helping! A few ground rules keep this project simple and private.

- **No dependencies.** Everything uses Node's built-in modules. Please keep it that way.
- **No build step.** `public/` is plain HTML, CSS and JavaScript.
- **Never commit real people.** Use the demo families or obviously fictional data:
  `example.com` emails and `555-01xx` phone numbers. `data/`, `.vcf`, `.xlsx`
  and `.csv` files are git-ignored for this reason.
- Before you push, run:

  ```
  npm run privacy-check
  npm run check
  ```

  The same checks run on every push via GitHub Actions.
- Keep pull requests small and describe what you tested (browser, phone, Windows/Mac).
