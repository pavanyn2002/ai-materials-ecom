# Change how the platform works

**For:** admins and the Finance team who look after the platform's settings.
**App:** Ops, the operations console for the platform's own team.

The Settings console lets you change how the platform behaves without a new release. This guide
shows how to change a setting and read its history, open and pause cities, check the templates the
platform prints from, move a configuration between platforms, and bring in new tax values as a rule
pack that a second person activates.

## Before you start

- You are signed in to Ops with the **admin** role (see [Sign in and find your way around](sign-in-and-overview.md)).
- Importing and activating a rule pack needs two members of Finance: the person who reviews a pack
  cannot activate it.

## 1. Open the Settings console

![The Settings overview listing every setting with its group, value in force and source](../../images/ops/platform-settings/01-open-the-settings-console.jpg)

Click **Settings** in the menu. **Every setting** lists what the platform lets you change, with its
group, the value in force and where it comes from (such as **Shipped default**). The menu on the
left groups the settings by area, and the search box at the top finds a setting by name or help
text. Click **Back to Ops** to return to the console.

## 2. Change a setting

![The Change Samples per order dialog with a new value of 3 and a note](../../images/ops/platform-settings/02-change-a-setting.jpg)

Open a group (here **Samples**) and click **Change** beside the setting. Each setting says who
decides it and when a change takes effect, for example **One person decides, in force at once.**
Enter the new value and, if you like, a **Note** saying why, then click **Save**. The form only
accepts values the setting allows; here, a whole number from 1 to 20.

## 3. See every value it has had

![The setting's history page with the new value, who set it, when it took effect and the note](../../images/ops/platform-settings/03-see-every-value-it-has-had.jpg)

Click **History** beside the setting. It lists every value, who drafted and decided it, when it
took effect and the note they left. Values are never overwritten; each change is a new row.

## 4. Open, pause and resume cities

![The Cities page with one city live, one coming soon and one paused](../../images/ops/platform-settings/04-open-pause-and-resume-cities.jpg)

Open **Cities** under **Admin**. Each city shows whether it is ready: the platform's GST number in its
state, its service area by PIN code, and the packages priced there. Click **Pause** beside a city to
stop new work there (work already booked carries on), and **Resume** to open it again. A city that
is **Coming soon** has a **Launch** button.

## 5. Edit the documents the platform prints

![The Document templates page listing invoices, credit notes, statements and receipts](../../images/ops/platform-settings/05-edit-the-documents-the-platform-prints.jpg)

Open **Document templates**. Invoices, credit notes, the trade statement, delivery challans and receipts print from
these templates, each in the languages the platform offers. **Rules** shows which ones are statutory
and need a second person, and which one person can change.

## 6. Check a template before saving

![A payment receipt template open in the editor, with the message It passes every check activation runs](../../images/ops/platform-settings/06-check-a-template-before-saving.jpg)

Open a template to edit it. **What it may use** lists the values and optional blocks you can put in
it. Click **Check it** to make sure it passes every rule before it is used; the check also prints
sample documents so you can see how it will look. Then save it.

## 7. Move a configuration between platforms

![The Compare or import a package dialog, showing every item the same as here](../../images/ops/platform-settings/07-move-a-configuration-between-platforms.jpg)

Open **Configuration packages**. Click **Export**, choose what to include (such as the commercial and
brand settings in force and your custom fields) and click **Download the file**. To bring in a file
from another platform, open **Compare or import a package**, choose the file and click **Compare
first**: it shows what is new, changed or in conflict, and stores nothing. Click **Import** when you
are ready.

## 8. Import a rule pack of tax values

![A newly imported rule pack, its worked examples and its three rows waiting for a decision](../../images/ops/platform-settings/08-import-a-rule-pack-of-tax-values.jpg)

When tax rates or limits change, Finance brings them in as a rule pack. Open **Rule packs**, click
**Import a pack**, choose the file and click **Import**. The pack arrives as a draft: each row shows
the value now and in the pack, the date it applies from and the notification behind it. Nothing
changes until every row is decided and a second person activates it.

## 9. Accept or exclude each row, then review

![The rule pack after review: two rows accepted, one excluded, and the worked examples passing](../../images/ops/platform-settings/09-accept-or-exclude-each-row-then-review.jpg)

Click **Accept** on the rows that apply and **Exclude** on the rest, then click **Mark reviewed**. The
worked examples under **Golden cases** must pass with your decisions. The page then says **You
imported, decided or reviewed this pack, so someone else activates it.**

## 10. A second person activates it

![The rule pack marked Active, seen by the second member of Finance](../../images/ops/platform-settings/10-a-second-person-activates-it.jpg)

A second member of Finance signs in as themselves, opens the pack, clicks **Activate…** and confirms.
The pack shows **Active**: only the accepted rows take effect, each from its own date, and the
excluded rows do not.

## What happens next

The new values apply from their dates, and every change stays in the setting's history. To change
how the platform looks and which languages it speaks, see
[Rename, recolour and add languages](brand-look-and-languages.md).

**Related guides**

- [Rename, recolour and add languages](brand-look-and-languages.md)
- [Look after the money](money.md)
- [Win customers and keep them coming](growth.md)
- [The operator guide](../../users/operator.md)
