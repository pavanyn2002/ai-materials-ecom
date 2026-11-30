// The shipped brand: a placeholder, Acme Build (TB-01; PRODUCT_PLAN.md §3.3). Every name,
// identifier, address and domain here is a stand-in that passes the validators: a deployment sets
// its real product, legal identity and site colours in the Settings console (`brand.*` settings,
// whose defaults these are); domains, fonts, shape, text greys, the console surface and asset
// files stay here.
import type { BrandConfig } from './schema';

const local = (port: number) => `http://localhost:${port}`;

/**
 * Soft, hueless shadows on Tailwind's step names, which the components use (TB-02 keeps the
 * values; docs/design/re-skin.md).
 */
const SHADOWS = {
  '2xs': '0 1px rgb(0 0 0 / 0.05)',
  xs: '0 1px 2px 0 rgb(0 0 0 / 0.05)',
  sm: '0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)',
  md: '0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)',
  lg: '0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)',
  xl: '0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1)',
  '2xl': '0 25px 50px -12px rgb(0 0 0 / 0.25)',
};

export const brandConfig: BrandConfig = {
  names: {
    product: 'Acme Build',
    pro: 'Acme Build Pro',
    seller: 'Acme Build Seller Hub',
    ops: 'Acme Build Ops',
  },
  copy: {
    tagline: 'Home renovation by checked vendors, paid one milestone at a time.',
    description: 'Home improvement by checked professionals, paid one milestone at a time.',
  },
  // Placeholders that pass the validators (the GSTIN's check digit included): the operator sets
  // the real ones in the Settings console (`brand.legal.*`).
  legal: {
    entityName: 'Acme Build Private Limited',
    // Placeholder GSTIN (Karnataka, check digit valid); the operator sets the real one.
    gstin: '29AAACA0000A1ZU',
    // Placeholder street; the operator sets the registered address.
    address: '1 Example Street, Placeholder Layout, Bengaluru 560001',
    // Placeholder PAN, the GSTIN's characters 3 to 12; the operator sets the real one.
    pan: 'AAACA0000A',
    // Placeholder CIN; the operator sets the real one.
    cin: 'U62099KA2026PTC000001',
  },
  // Placeholder senders; the operator sets them in the Settings console (`brand.email.*`).
  email: {
    fromName: 'Acme Build',
    fromAddress: 'noreply@example.com',
    supportAddress: 'support@example.com',
  },
  // The sender's number belongs to the WhatsApp provider's account, not here.
  whatsapp: { senderName: 'Acme Build' },
  support: {
    // Placeholder number; the operator sets the support line (`brand.support.*`).
    phone: '+918000000000',
    // A placeholder until the operator names the grievance officer (§3.3); the phone is the
    // support line's until the officer has one (consumer-protection-2026.md CP11). The name is a
    // stand-in person, not the role: the pages say "our Grievance Officer, {name}", so a name equal
    // to the designation read twice.
    grievanceOfficer: {
      name: 'Meera Iyer',
      designation: 'Grievance Officer',
      email: 'grievance@example.com',
      phone: '+918000000000',
    },
  },
  domains: {
    development: {
      web: local(3000),
      pro: local(3001),
      seller: local(3002),
      ops: local(3003),
      api: local(4000),
      assets: local(4900),
    },
    // Placeholder hosts: a deployment sets its own.
    staging: {
      web: 'https://staging.example.com',
      pro: 'https://pro.staging.example.com',
      seller: 'https://seller.staging.example.com',
      ops: 'https://ops.staging.example.com',
      api: 'https://api.staging.example.com',
      assets: 'https://assets.staging.example.com',
    },
    production: {
      web: 'https://www.example.com',
      pro: 'https://pro.example.com',
      seller: 'https://seller.example.com',
      ops: 'https://ops.example.com',
      api: 'https://api.example.com',
      assets: 'https://assets.example.com',
    },
  },
  // The re-skin's neutral construction palette (TB-02, docs/design/re-skin.md): concrete greys for
  // the grounds and text, a steel blue for actions, links and focus, a safety orange for calls to
  // act and a safety ochre for highlights. Every fill reaches WCAG AA as it is with the text it
  // carries (white on the blue 6.84:1 and on the orange 4.53:1, dark ink on the ochre 7.47:1);
  // the token build shades only coloured text drawn in a seed's hue (orange and ochre text, status
  // text).
  theme: {
    colors: {
      // Steel blue: buttons, links, the focus ring.
      primary: '#1f5f8b',
      // Safety orange: calls to act and counts.
      secondary: '#c2561a',
      // Safety ochre: highlights, ratings, the header's rule.
      tertiary: '#e8a317',
      // Concrete grey; borders and sunken greys come from its scale.
      neutral: '#6b6a66',
      success: '#2f7a45',
      warning: '#b7791f',
      danger: '#b42318',
      // Brick: material and the current place, drawn as text and lines.
      clay: '#a0522d',
    },
    // Light concrete for the page, a darker concrete for panels and wells.
    paper: '#f5f4f1',
    surface: '#e9e7e2',
    // Charcoal text greys.
    ink: { body: '#1d2125', muted: '#4a4f54', subtle: '#61666b' },
    // Squarer corners: controls 4px, containers 10px.
    shape: { radius: '0.375rem', shadows: SHADOWS },
    // Open faces (SIL OFL 1.1), self-hosted: IBM Plex Sans for text, figures and headings, IBM Plex
    // Mono for codes; Hindi and Kannada come from the Noto faces (packages/design-tokens/fonts).
    fonts: { sans: 'IBM Plex Sans', heading: 'IBM Plex Sans', mono: 'IBM Plex Mono' },
    // Ops (Q3): the same steel blue on cooler, lighter greys; fixed, not a runtime setting (Q5).
    console: {
      colors: {
        primary: '#1f5f8b',
        secondary: '#c2561a',
        tertiary: '#e8a317',
        neutral: '#646b72',
        success: '#23794a',
        warning: '#a76200',
        danger: '#b42318',
        // Ops' current place and outlines follow its blue.
        clay: '#1f5f8b',
      },
      paper: '#f4f5f6',
      surface: '#e8eaec',
      ink: { body: '#16191c', muted: '#454b51', subtle: '#5b6168' },
      shape: { radius: '0.375rem', shadows: SHADOWS },
    },
  },
  // The files under `<assets domain>/brand/`, from packages/brand-config/assets.
  assets: {
    'logo.primary': 'logo.png',
    'logo.mark': 'logo-mark.png',
    favicon: 'favicon.ico',
    'app.icon.512': 'icon-512.png',
  },
};
