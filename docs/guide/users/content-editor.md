# Content editor guide: the CMS

This guide is for the **content editors** on the platform's team: the people who write the pages
customers read on the website. You use the **content editor** (the CMS) on a computer.

The CMS is where you:

- write and publish **material guides, trade events, city and locality pages and articles** for
  the public website;
- keep the **homepage** and **redirects** up to date.

Everything you save is a draft first, and nothing reaches the website until you publish it.

> The screenshots come from a demonstration copy of the platform. Page addresses ending in a run of
> random letters were made by automated test runs.

## Contents

- [Getting started](#getting-started)
- [Publish content](#publish-content)
- [What is in the menu](#what-is-in-the-menu)
- [Tips](#tips)
- [Common questions](#common-questions)
- [Where to get help](#where-to-get-help)

## Getting started

### Signing in

Editors sign in with their **staff account**, the same company account they use for the Ops
console. The CMS has no separate password. Your editor profile is created the first time you sign
in.

### Who can do what

- To **save drafts**, you need permission to edit content.
- To **publish**, delete a page, or save a redirect (which takes effect at once), you need
  permission to publish.

In the platform's standard roles, the **ops** role has both, and admins have them too. If you can
save but not publish, ask an admin.

### Finding your way

The dashboard lists everything you can edit, in groups: **Globals** (the homepage), **Admin**
(editors and redirects) and **Pages**. Click a card to open its list, or
the **+** to start a new item. The menu button at the top left opens the same list from any page.

![The CMS dashboard: the homepage, editors and redirects, and the page collections](../images/cms/publish-content/01-sign-in-to-the-content-editor.jpg)

Open the collection you want to work on, or click **+** to create a new item.

### Language

The CMS and its content are in one language. Customer-facing translations of the website's own
words are managed by the platform team in the Ops console (see the
[operator guide](operator.md#brand-look-and-languages)).

## Publish content

### Write a page and publish it

1. **Write.** Give the page its title and its address on the website (the *slug*, in lowercase
   words joined by hyphens). Then fill in the rest: a material guide names its shop category and
   the products it recommends; a trade event has its kind, dates, venue and a short summary.
2. **Save Draft.** A draft is saved but stays off the website.
3. **Publish changes.** The page shows on the website straight away. Later edits show as soon as
   you publish again.

The status line at the top says whether you are looking at a draft or a published page.

**Versions.** Every page keeps its earlier versions. Open **Versions** to compare them or go back
to one.

**Moving a page.** If you change a page's address, the CMS adds a redirect automatically, so old
links still work.

## What is in the menu

| Collection | What it is for |
|---|---|
| **Homepage** | The website's home page. |
| **Cities** and **Localities** | Pages for each city and neighbourhood, with their PIN codes. |
| **Material Guides** | Guides to choosing materials, one per shop category, with up to 12 recommended products. Shown under `/guides/`. |
| **Articles** | General articles and advice. |
| **Events** | Trade events: showroom evenings, launches and training sessions. Shown on the trade page (`/trade`), each with its own page. An event must end after it starts. |
| **Media** | Images used across the pages. Location data is removed from photos when they are uploaded. |
| **Editors** | The people who edit content. |
| **Redirects** | Old addresses that point to new ones. They take effect as soon as they are saved. |

## Tips

- **Save drafts often.** A draft never reaches the website.
- **Choose the address with care.** Short, readable addresses are easier to share. If you change one
  later, the redirect is added for you.
- **Check the status line** before you leave a page: Draft or Published.
- **For events, check the dates.** An event that ends before it starts cannot be published.

## Common questions

**I published, but I can't see the change.**
Published pages refresh on the website straight away. Reload the page. If it still looks old, check
that the status says Published and not Draft.

**Can I undo a change?**
Yes. Open **Versions** and go back to an earlier version, then publish it.

## Where to get help

- An **admin** can give you permission to publish.
- For how the CMS fits into the platform, see the [technical guides](../technical/README.md).
