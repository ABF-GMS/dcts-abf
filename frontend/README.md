This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

## English and Punjabi translations

User-facing translations live in `messages/en.json` and `messages/pa.json`. The language
selector stores the selected locale in the `dcts_locale` cookie and applies it across the
admin, inspector, and firm portals.

Punjabi copy must be reviewed by a fluent Punjabi reviewer before release:

1. Run `npm run i18n:review` to regenerate `messages/translation-review.csv`.
2. Have the reviewer mark each row as approved or provide corrected Punjabi copy.
3. Apply corrections to `messages/pa.json`.
4. Run `npm run i18n:check` to verify that both dictionaries have matching keys and placeholders.
5. Test both languages at desktop and mobile widths, including forms, validation errors, tables,
   empty states, and long Punjabi labels.

Do not treat machine translation as final regulatory copy. Keep identifiers, licence numbers,
drug names, batch numbers, and other source data unchanged unless the underlying data itself has
an approved Punjabi representation.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
