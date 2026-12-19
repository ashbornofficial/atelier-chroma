# Atelier Chroma

<img src="docs/media/social-preview.jpg" alt="Atelier Chroma in plum and coral, featuring Velvet Hour from The Silk Room collection" width="1280">

An interactive **3D art-print gallery and full-stack storefront**. Walk through The Silk Room, discover nine couture illustrations, and configure a made-to-order print before checkout.

[Watch the trailer](docs/media/atelier-chroma-trailer.mp4) · [Run locally](#run-locally) · [Setup and payments](docs/store-setup.md)

## See it in motion

[![Animated trailer showing Atelier Chroma’s walk-through gallery and print catalog](docs/media/atelier-chroma-preview.gif)](docs/media/atelier-chroma-trailer.mp4)

The short trailer uses the real storefront and sample orders. [Play or download the full MP4](docs/media/atelier-chroma-trailer.mp4).

## Inside the store

| The Silk Room | Mobile catalog |
| --- | --- |
| <img src="docs/media/gallery.webp" width="720" alt="Desktop Three.js gallery with curved pastel walls and nine framed couture prints"> | <img src="docs/media/mobile.webp" width="250" alt="Mobile Atelier Chroma storefront with a plum-and-coral hero and two-column print catalog"> |

| Configurable prints | Store administration |
| --- | --- |
| <img src="docs/media/print.webp" width="600" alt="Velvet Hour print detail with artwork, price, paper and framing options"> | <img src="docs/media/admin.webp" width="600" alt="Admin overview with order activity, paid order value, and top prints using sample orders"> |

[See the catalog](docs/media/catalog.webp) · [See checkout](docs/media/checkout.webp)

- **Explore and browse** a Three.js gallery with a searchable catalog, year and price controls, saved prints, and a persistent shopping bag.
- **Configure and check out** with size, paper, signature, and frame pricing, plus promotions and standard or express delivery.
- **Pay and follow an order** with cash on delivery, verified manual transfers, or configured Stripe, Razorpay, and custom hosted gateways. Customer accounts show tracking, order activity, reordering, and downloadable paid invoices.
- **Run the store** from an admin panel for catalog pricing, promotions, fulfillment, and order reporting. A SQLite outbox handles transactional email when SMTP is configured.

## Run locally

Use **Node.js 24+** and **Bun**.

```sh
bun install --frozen-lockfile
cp .env.example .env
npm run dev
```

Open [localhost:3000](http://localhost:3000). To add an administrator, set `ADMIN_EMAIL` and `ADMIN_PASSWORD` in your local environment, run `npm run admin`, then sign in at `/account` and open `/admin`.

```sh
npm run build
npm start
```

The production Express process serves the built React app and the API. The [setup guide](docs/store-setup.md) covers SQLite persistence, provider webhooks, deployment, and email.

## Stack

| Area | Technologies |
| --- | --- |
| Storefront | React, TypeScript, Vite, Tailwind CSS |
| 3D gallery | Three.js and WebGL |
| API and persistence | Node.js, Express, SQLite, Zod |
| Operations | Stripe and Razorpay adapters, PDFKit invoices, SMTP outbox |

```sh
npm run lint
npm test
npm run build
```

[GitHub listing copy and media guide](docs/github-listing.md)
