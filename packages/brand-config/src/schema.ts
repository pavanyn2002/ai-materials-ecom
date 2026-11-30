// Brand as configuration (PRD §13.3). Since R2-75 these values are the shipped defaults of the
// `brand.*` settings (docs/design/configuration.md §10 S4): a deployment renames the product, its
// legal identity and its site colours in the Settings console; domains, fonts, the text greys, the
// shape and the console surface stay here (ADR-0025 Q5, Q6).
import { z } from 'zod';

/**
 * The formats the brand's values keep, as pattern strings: the Settings registry declares its text
 * types with the same ones, so the console, core-api and the apps agree on what fits.
 */
export const BRAND_PATTERNS = {
  gstin: '^\\d{2}[A-Z]{5}\\d{4}[A-Z][A-Z\\d]Z[A-Z\\d]$',
  /** The income-tax PAN: five letters, four digits, a letter. */
  pan: '^[A-Z]{5}\\d{4}[A-Z]$',
  /** A company's CIN (Companies Act s.12(3)(c)): listing, industry, state, year, type, number. */
  cin: '^[LU]\\d{5}[A-Z]{2}\\d{4}[A-Z]{3}\\d{6}$',
  phone: '^\\+\\d{8,15}$',
  /** zod's own email rule, written so a browser's `pattern` (the `v` flag) accepts it too. */
  email:
    "^(?!\\.)(?!.*\\.\\.)[A-Za-z0-9_'+\\-.]*[A-Za-z0-9_+\\-]@([A-Za-z0-9][A-Za-z0-9\\-]*\\.)+[A-Za-z]{2,}$",
  /** A name people read, at least two letters long once trimmed (the grievance officer). */
  name: '^\\s*[^\\s<>][^<>\\n]*[^\\s<>]\\s*$',
  colour: '^#[0-9a-fA-F]{6}$',
} as const;

const pattern = (name: keyof typeof BRAND_PATTERNS, message: string) =>
  z.string().regex(new RegExp(BRAND_PATTERNS[name]), message);

const Url = z.url();
const Domains = z.object({ web: Url, pro: Url, seller: Url, ops: Url, api: Url, assets: Url });
const Hex = pattern('colour', 'a #rrggbb colour');
/** A name or a line people read: one line, no markup characters. */
const Line = (max: number, min = 1) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .regex(/^[^<>\n]*$/, 'one line of text');

/** A radius in rem: the scale's other steps are offsets from it (ADR-0025 D3). */
const Rem = z.string().regex(/^\d{1,2}(\.\d{1,4})?rem$/, 'a length in rem, e.g. 0.625rem');

const LENGTH = String.raw`-?(?:\d+|\d*\.\d+)(?:px)?`;
const SHADOW_COLOUR = String.raw`rgb\(\d{1,3} \d{1,3} \d{1,3} / (?:0|1|0?\.\d{1,3})\)`;
const SHADOW_LAYER = `(?:inset )?${LENGTH} ${LENGTH}(?: ${LENGTH}){0,2} ${SHADOW_COLOUR}`;
/** A CSS box shadow, one or more layers of lengths and an `rgb(r g b / a)`, nothing else. */
export const SHADOW_PATTERN = `^${SHADOW_LAYER}(?:, ${SHADOW_LAYER})*$`;
const ShadowValue = z.string().max(240).regex(new RegExp(SHADOW_PATTERN), 'a box shadow');

/** The shadow steps, as Tailwind names them (ADR-0025 D1: Tailwind's own scale). */
export const SHADOW_STEPS = ['2xs', 'xs', 'sm', 'md', 'lg', 'xl', '2xl'] as const;

/** One surface's colour and shape seeds (ADR-0025 D3, Q6). */
const SurfaceSeeds = {
  colors: z
    .object({
      /** The brand's action colour: buttons, links, the focus ring (role `brand`). */
      primary: Hex,
      /** The second brand colour: calls to act and signals (role `signal`). */
      secondary: Hex,
      /** The third: highlights, ratings and badges (role `highlight`). */
      tertiary: Hex,
      /** Borders, sunken greys and the dark theme's grounds. */
      neutral: Hex,
      success: Hex,
      warning: Hex,
      danger: Hex,
      /**
       * Clay: material, the editorial portfolio, the current place (`--color-clay`), drawn as
       * text and lines in an AA shade of it. Not `accent`, which is the primary action's role.
       */
      clay: Hex,
    })
    .strict(),
  /** The paper the apps are printed on: page, splash screen and browser chrome. */
  paper: Hex,
  /** Panels and wells that sit on the page (role `surface-sunken`); cards stay white. */
  surface: Hex,
  /** The text greys: body, secondary and meta text (config only; checked against the paper). */
  ink: z.object({ body: Hex, muted: Hex, subtle: Hex }).strict(),
  /** Corner radius and shadows. */
  shape: z
    .object({
      radius: Rem,
      shadows: z
        .object({
          '2xs': ShadowValue,
          xs: ShadowValue,
          sm: ShadowValue,
          md: ShadowValue,
          lg: ShadowValue,
          xl: ShadowValue,
          '2xl': ShadowValue,
        })
        .strict(),
    })
    .strict(),
};

/** Keys apps use for brand assets; the file behind each key is configuration. */
export const ASSET_KEYS = ['logo.primary', 'logo.mark', 'favicon', 'app.icon.512'] as const;
export type AssetKey = (typeof ASSET_KEYS)[number];

export const BrandConfig = z
  .object({
    /** Product names as shown to people. */
    names: z.object({
      product: Line(60),
      pro: Line(60),
      seller: Line(60),
      ops: Line(60),
    }),
    /** The line under the name (the footer), and the installable app's description. */
    copy: z.object({ tagline: Line(160), description: Line(200) }).strict(),
    legal: z.object({
      entityName: Line(160),
      gstin: pattern('gstin', 'GSTIN format'),
      address: Line(300),
      pan: pattern('pan', 'PAN format'),
      cin: pattern('cin', 'CIN format'),
    }),
    email: z.object({
      fromName: Line(60),
      fromAddress: pattern('email', 'an email address'),
      supportAddress: pattern('email', 'an email address'),
    }),
    whatsapp: z.object({ senderName: Line(60) }),
    support: z.object({
      phone: pattern('phone', 'a phone number with its country code'),
      /**
       * The grievance officer the Consumer Protection (E-Commerce) Rules 2020 r.4(4) require
       * on the site (docs/design/support.md §9 Q1): placeholders until the owner names them.
       */
      grievanceOfficer: z.object({
        name: Line(120, 2),
        /** Rules r.4(4) ask for the officer's designation with the name and contact. */
        designation: Line(120, 2),
        email: pattern('email', 'an email address'),
        /** With the country code (consumer-protection-2026.md CP11). */
        phone: pattern('phone', 'a phone number with its country code'),
      }),
    }),
    domains: z.object({ development: Domains, staging: Domains, production: Domains }),
    /**
     * The seeds `pnpm tokens:build` turns into the full token set (plan §5.9, ADR-0025 D3): the
     * `site` surface (web, Pro, Seller Hub) at the top level, and the `console` surface (Ops) under
     * `console`. Fonts are shared.
     */
    theme: z
      .object({
        ...SurfaceSeeds,
        /**
         * Font families by name (ADR-0025 D6): text and figures, headings, code. The apps load
         * each face with next/font (`--font-face-<role>`); emails and PDFs name them.
         */
        fonts: z
          .object({
            sans: z.string().min(1),
            heading: z.string().min(1),
            mono: z.string().min(1),
          })
          .strict(),
        /** Ops' look (F-7, Q3): the same roles from its own seeds; not a runtime setting (Q5). */
        console: z.object(SurfaceSeeds).strict(),
      })
      .strict(),
    /** File names under `<assets domain>/brand/`; renaming the product swaps these files. */
    assets: z.record(z.enum(ASSET_KEYS), z.string().regex(/^[\w.-]+$/, 'a file name')),
  })
  .strict();

export type BrandConfig = z.infer<typeof BrandConfig>;
export type BrandEnvironment = keyof BrandConfig['domains'];
