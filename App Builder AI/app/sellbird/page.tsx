import { ProductPage } from '@/components/marketing/product-page';

export default function SellbirdPage() {
  return (
    <ProductPage
      eyebrow="Sellbird by Appweaver"
      title="Turn product conversations into qualified growth."
      description="Sellbird brings campaign planning, lead capture, reply intelligence and approval-first outreach into the Appweaver workspace you already use."
      highlights={[
        { title: 'Find and qualify buyers', description: 'Capture leads from your project, enrich the pipeline and keep consent and suppression controls visible.' },
        { title: 'Review every message', description: 'Build multi-step sequences that create drafts for approval instead of silently sending autonomous outreach.' },
        { title: 'Learn from delivery', description: 'Bounce, complaint and mailbox events update suppression and deliverability safeguards for each project.' },
        { title: 'One Appweaver account', description: 'Sellbird uses Appweaver authentication, project access rules and marketing APIs; there is no disconnected duplicate dashboard.' },
      ]}
      faqs={[
        { question: 'Does Sellbird send automatically?', answer: 'No. Drafts require explicit approval. Autopilot remains disabled unless an owner enables an existing project policy.' },
        { question: 'Can I connect my mailbox?', answer: 'Gmail and Microsoft Graph webhook adapters require provider configuration. IMAP is exposed as an authenticated polling adapter and will not guess credentials.' },
      ]}
      ctaLabel="Open Appweaver"
    />
  );
}
