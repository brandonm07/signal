// Solutions and industries: one source for the nav, the index pages, the
// homepage tiles and each detail page. Proof only cites engagements already
// published on /results (figures confirmed by the owner). Do not add a
// result here that is not on /results.

export const CALL = 'https://calendly.com/signaladvise-info/30min';

export type Proof = { tag: string; stat: string; label: string; body: string; href: string };

export const PROOF: Record<string, Proof> = {
  manufacturer: {
    tag: 'Manufacturing · 10 locations',
    stat: '$94,000',
    label: 'first-year savings',
    body: 'Site-by-site inventory, newer network options priced, backup lines kept, and the renewal renegotiated ahead of the deadline.',
    href: '/results',
  },
  retail: {
    tag: 'Retail · multi-site',
    stat: '6 → 1',
    label: 'providers',
    body: 'Five carrier invoices and a separate cloud phone contract consolidated onto one provider, with stronger service and credit terms.',
    href: '/results',
  },
  smallbiz: {
    tag: 'Small business · 1 location',
    stat: '23%',
    label: 'lower monthly spend',
    body: 'Invoice checked against the original contract, credits recovered for retired services, and the next term renegotiated early.',
    href: '/results',
  },
  stjames: {
    tag: 'Church · technology advisory',
    stat: 'St. James',
    label: 'named with permission',
    body: 'Rebuilt the website and built a staff portal so the office can make changes and process updates themselves.',
    href: '/results#st-james',
  },
};

// Assess, Negotiate, Manage: how every engagement runs.
export const LIFECYCLE = [
  { n: '01', t: 'Assess', b: 'We read every bill and contract and find what you are overpaying, what renews when, and what you no longer use.' },
  { n: '02', t: 'Negotiate', b: 'We get competing quotes and push your current provider. You pick the deal; we handle the calls and the paperwork.' },
  { n: '03', t: 'Manage', b: 'We check each invoice against the contract every month, so savings stay put and renewals never sneak up.' },
];

export type Link = { href: string; label: string };

export type Solution = {
  slug: string;
  name: string;
  short: string; // tile text: the problem in the buyer's words
  title: string; // <title>
  description: string; // meta description
  headline: string;
  lede: string;
  signs: string[]; // "this is you if..."
  outcomes: string[];
  steps: [string, string, string]; // Assess, Negotiate, Manage, specific to this problem
  proof: (keyof typeof PROOF)[];
  start: Link; // best first step
  tools: Link[];
  package: Link;
};

export const SOLUTIONS: Solution[] = [
  {
    slug: 'lower-telecom-bills',
    name: 'Lower my telecom and internet bills',
    short: 'Bills keep creeping up and nobody has time to read them.',
    title: 'Lower Business Telecom and Internet Bills | Signal Advisory, Kansas City',
    description: 'We read your internet, phone and cell bills line by line, recover credits and negotiate the price down, usually with the providers you already have. No savings, no fee.',
    headline: 'Pay less for the same service.',
    lede: 'Most business bills carry fees, retired lines and quiet rate increases nobody catches. We find them, get the money back, and lower the rate, usually without changing providers.',
    signs: [
      'Your bill went up and nobody can say why',
      'You still pay for lines or locations you no longer use',
      'Nobody has compared your rate to the market in years',
    ],
    outcomes: ['A lower monthly bill', 'Credits back for past overcharges', 'The same providers and service, if you want them'],
    steps: [
      'Every line of every invoice checked against your contract.',
      'Credits claimed, rates pushed down with competing quotes in hand.',
      'Monthly checks so the savings do not drift back.',
    ],
    proof: ['smallbiz', 'retail'],
    start: { href: '/audit', label: 'Free bill review' },
    tools: [
      { href: '/tools/ai-bill-reader', label: 'AI bill reader' },
      { href: '/tools/invoice-fee-decoder', label: 'Invoice fee decoder' },
    ],
    package: { href: '/services#success-fee', label: 'No savings, no fee: how the success fee works' },
  },
  {
    slug: 'contract-renewal',
    name: 'Get ready for a contract renewal',
    short: 'A big carrier contract is up in the next year.',
    title: 'Carrier Contract Renewal and Bid Management | Signal Advisory',
    description: 'Start six to nine months out. We write the requirements, run competitive bids, negotiate with the provider you pick and mark up the contract before you sign.',
    headline: 'Renewals are where the biggest savings live.',
    lede: 'Providers count on you renewing at whatever price they send. Starting six to nine months early, with real competing bids, changes that conversation.',
    signs: [
      'An internet, phone, network or wireless contract ends within a year',
      'You got a renewal notice with a higher rate',
      'You are not sure what happens if you do nothing (auto-renewal)',
    ],
    outcomes: ['Competing bids side by side', 'Better price, term, credits and exit rights', 'A contract you understand before you sign'],
    steps: [
      'Requirements written from how you actually use the service, plus a renewal timeline.',
      'Competitive bids, then negotiation with the provider you pick, including your current one.',
      'Renewal dates tracked so the next one starts early too.',
    ],
    proof: ['manufacturer'],
    start: { href: '/consulting#renewal-bid', label: 'Carrier Renewal and Bid Management' },
    tools: [{ href: '/tools/carrier-renewal-checklist', label: 'Carrier renewal checklist' }],
    package: { href: '/consulting#renewal-bid', label: 'From $2,500, or a success fee on savings' },
  },
  {
    slug: 'network-modernization',
    name: 'Modernize my network (SD-WAN)',
    short: 'Our locations run on an older, expensive private network.',
    title: 'SD-WAN and Network Modernization Advisory | Signal Advisory',
    description: 'Independent advice on moving from MPLS and older private networks to SD-WAN: options priced site by site, backup connections kept where outages cost money.',
    headline: 'A faster network that costs less, without losing your backup lines.',
    lede: 'Older private networks connecting your locations are often the biggest line on the bill. Newer options can cost less, but the wrong design is locked in for years. We price it site by site first.',
    signs: [
      'You have several locations on MPLS or another private network',
      'Different sites renew on different dates with different carriers',
      'An outage at one site stops work there',
    ],
    outcomes: ['A site-by-site plan with real prices', 'Backup connections where they pay for themselves', 'One renewal timeline instead of many'],
    steps: [
      'Every site mapped: what it has, what it costs, when it renews.',
      'Options priced, including keeping what works, then provider and terms selected.',
      'Oversight while the provider installs and cuts over.',
    ],
    proof: ['manufacturer'],
    start: { href: '/consulting#modernization', label: 'Network and Phone Modernization' },
    tools: [{ href: '/tools/sdwan-vs-mpls-worksheet', label: 'SD-WAN vs MPLS worksheet' }],
    package: { href: '/consulting#modernization', label: 'Fixed fee, quoted before we start' },
  },
  {
    slug: 'cloud-phones',
    name: 'Move to cloud phones',
    short: 'Our phone system is old, or split across too many vendors.',
    title: 'Cloud Phone System (UCaaS) Advisory | Signal Advisory',
    description: 'Independent help choosing and moving to a cloud phone system: requirements, provider selection, contract terms and oversight during the move.',
    headline: 'Phones that work anywhere, on one bill.',
    lede: 'On-site phone systems and separate phone contracts add cost and hassle. We help you pick a cloud phone system that fits how you work, and often fold it in with your internet.',
    signs: [
      'Your phone system is on-site and aging',
      'Phones, internet and conferencing come from different vendors',
      'Staff work from home or move between locations',
    ],
    outcomes: ['One provider and one statement where it makes sense', 'Features you will actually use', 'Contract terms that protect you'],
    steps: [
      'How your team uses the phones today, and what it all costs.',
      'Providers compared and negotiated, often bundled with your internet.',
      'Move overseen, then invoices checked against the new contract.',
    ],
    proof: ['retail'],
    start: { href: '/consulting#modernization', label: 'Network and Phone Modernization' },
    tools: [{ href: '/tools/technology-spend-inventory', label: 'Technology spend inventory' }],
    package: { href: '/consulting#modernization', label: 'Fixed fee, quoted before we start' },
  },
  {
    slug: 'business-wireless',
    name: 'Manage company wireless',
    short: 'Company cell phones are costing more than they should.',
    title: 'Business Wireless and Mobile Fleet Cost Review | Signal Advisory',
    description: 'We review company cell phone bills for unused lines, wrong plans and fees, consolidate where it pays, and check the bill every month.',
    headline: 'Every company phone on the right plan.',
    lede: 'Cell phone bills hide unused lines, old plans and add-on fees. We clean them up, consolidate carriers where it pays, and keep watching the bill.',
    signs: [
      'You pay for phones nobody carries anymore',
      'Lines are spread across more than one carrier',
      'The wireless bill is long and nobody reads it',
    ],
    outcomes: ['Unused lines cancelled', 'Plans matched to actual use', 'Fees and add-ons you did not ask for removed'],
    steps: [
      'Every line checked for use, plan and fees.',
      'Plans and carriers renegotiated or consolidated.',
      'Monthly checks for new lines, upgrades and fees.',
    ],
    proof: [],
    start: { href: '/audit', label: 'Free bill review' },
    tools: [
      { href: '/tools/ai-bill-reader', label: 'AI bill reader' },
      { href: '/tools/invoice-fee-decoder', label: 'Invoice fee decoder' },
    ],
    package: { href: '/consulting#advisor', label: 'Ongoing Technology Spend Advisor' },
  },
  {
    slug: 'ai-in-operations',
    name: 'Put AI to work in operations',
    short: 'Our team spends hours on repetitive work.',
    title: 'AI Readiness Assessment for Small and Midsize Businesses | Signal Advisory',
    description: 'We sit with your team, find the one or two places AI would genuinely save time, pick tools that fit your current software, set them up and train your people.',
    headline: 'One or two things that save time on Monday morning.',
    lede: 'Most businesses do not need an AI strategy. They need a few hours back each week. We find where the time goes, set up tools that fit what you already use, and show people how to use them.',
    signs: [
      'People copy data between tools that do not talk to each other',
      'The same quotes, reports and replies get retyped every week',
      'You have tried AI tools but nobody kept using them',
    ],
    outcomes: ['Hours back each week', 'Tools that fit your current software', 'Clear rules on what stays away from customer data'],
    steps: [
      'Workflow interviews to find where the hours go.',
      'A written plan with tool picks, setup cost and timeline, priced before we start.',
      'Setup and training, then a check that people are still using it.',
    ],
    proof: [],
    start: { href: '/services#ai-readiness', label: 'AI Readiness Assessment' },
    tools: [],
    package: { href: '/services#ai-readiness', label: 'Price set before we start' },
  },
];

export type Industry = {
  slug: string;
  name: string;
  short: string;
  href: string; // detail page (small business uses its existing page)
  title?: string;
  description?: string;
  headline?: string;
  lede?: string;
  pains?: string[];
  proof?: keyof typeof PROOF;
  quotes?: { q: string; by: string }[];
  solutions?: string[]; // solution slugs
};

export const INDUSTRIES: Industry[] = [
  {
    slug: 'manufacturing',
    name: 'Manufacturing',
    short: 'Multi-site networks, backup lines and scattered renewals.',
    href: '/industries/manufacturing',
    title: 'Telecom and Network Cost Advisory for Manufacturers | Signal Advisory',
    description: 'Independent telecom and network advisory for manufacturers with several locations: site-by-site inventory, SD-WAN pricing, backup lines kept, renewals renegotiated early.',
    headline: 'Keep every plant connected, for less.',
    lede: 'Manufacturers often run several sites on older private networks, with backup lines, different carriers and renewal dates all over the calendar. That is exactly where the money hides.',
    pains: [
      'Several plants or warehouses on MPLS or other older networks',
      'Backup connections nobody wants to lose',
      'Renewals scattered across carriers and dates',
      'No single inventory of what each site has and pays',
    ],
    proof: 'manufacturer',
    solutions: ['network-modernization', 'contract-renewal', 'lower-telecom-bills'],
  },
  {
    slug: 'retail',
    name: 'Multi-site retail',
    short: 'Many locations, many carrier invoices, one team to manage it.',
    href: '/industries/retail',
    title: 'Telecom Consolidation for Multi-Site Retail | Signal Advisory',
    description: 'We consolidate internet, phone and cloud phone contracts across retail locations onto fewer providers, with one statement and stronger service and credit terms.',
    headline: 'Every store connected, on one bill.',
    lede: 'Each new location tends to bring its own internet and phone contract. A few years later there are five carriers, rolling renewals and support calls nobody owns.',
    pains: [
      'A different carrier, bill and renewal date at each store',
      'Support problems that bounce between vendors',
      'Phones and internet bought separately',
      'Opening or closing a location turns into a contract mess',
    ],
    proof: 'retail',
    solutions: ['cloud-phones', 'lower-telecom-bills', 'network-modernization'],
  },
  {
    slug: 'small-business',
    name: 'Small business',
    short: 'One location, one bill, and no time to read it.',
    href: '/small-business',
  },
  {
    slug: 'churches-nonprofits',
    name: 'Churches and nonprofits',
    short: 'Small staff, tight budgets, technology that should just work.',
    href: '/industries/churches-nonprofits',
    title: 'Technology Help for Churches and Nonprofits | Signal Advisory, Kansas City',
    description: 'Technology advisory for churches and nonprofits: websites the staff can run themselves, lower phone and internet bills, and practical help with AI. Kansas City.',
    headline: 'Technology your staff can run themselves.',
    lede: 'Churches and nonprofits run on small staffs and careful budgets. The technology should save time, not create another job. We start with how your people actually work.',
    pains: [
      'A website that is hard to keep current',
      'Routine updates that take too much staff time',
      'Phone and internet contracts nobody has reviewed in years',
      'Interest in AI, but no time to figure out where it fits',
    ],
    proof: 'stjames',
    quotes: [
      { q: 'Brandon, thank you for making our lives easier and the website so much more manageable.', by: 'Audrey, Rector, St. James' },
      { q: 'Brandon, it is so much easier to make changes and process updates through the portal you built us.', by: 'Office Manager, St. James' },
    ],
    solutions: ['lower-telecom-bills', 'ai-in-operations', 'contract-renewal'],
  },
];

export const solutionBySlug = (s: string) => SOLUTIONS.find((x) => x.slug === s);
