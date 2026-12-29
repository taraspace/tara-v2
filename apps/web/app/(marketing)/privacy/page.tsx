import type { Metadata } from "next";

import { MarketingPageShell } from "@/components/marketing/marketing-page-shell";
import { createPageMetadata } from "@/lib/seo";

export const metadata: Metadata = createPageMetadata({
  title: "Privacy Policy",
  description:
    "How Tara collects, uses, protects, and shares personal information and workspace content.",
  path: "/privacy",
});

const updatedAt = "December 29, 2026";

export default function PrivacyPolicyPage() {
  return (
    <MarketingPageShell>
      <article className="max-w-3xl">
        <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">
          Last updated: {updatedAt}
        </p>
        <h1 className="mt-4 text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
          Privacy Policy
        </h1>

        <div className="mt-8 space-y-8 text-base leading-7 text-muted-foreground">
          <section>
            <h2 className="text-xl font-semibold text-foreground">Overview</h2>
            <p className="mt-3">
              TaraSpace is an AI workspace. You chat with Tara, an AI assistant,
              and use apps beside the chat, such as notes, calendar, messages,
              files, and code. This Privacy Policy explains what information we
              collect, how we use it, when we share it, and the choices you have.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-foreground">Information We Collect</h2>
            <p className="mt-3">We collect the information needed to operate Tara:</p>
            <ul className="mt-3 list-disc space-y-2 pl-6">
              <li>
                Account information provided through Google sign-in, such as
                your name, email address, role, account status, and profile image.
              </li>
              <li>
                Chat prompts and responses, what you make and keep in the apps,
                and files or images you choose to upload.
              </li>
              <li>
                Purchase records when you buy credit, such as the amount and
                order number. Payment is made on the page of our payment
                provider, Polar, so we do not receive your card number.
              </li>
              <li>
                Information from services you connect, such as Google, GitHub, or
                Notion, when Tara uses them for you.
              </li>
              <li>
                Authentication and security data, such as session information,
                sign-in attempts, rate-limit events, and admin account actions.
              </li>
              <li>
                Support and feedback information, such as issue reports,
                screenshots or diagnostic context you submit, browser, device,
                viewport, page path, language, and timezone.
              </li>
              <li>
                Usage and analytics data, such as page views and basic product
                interaction information collected through analytics tools.
              </li>
              <li>
                Local preferences, such as theme and sidebar state, which may be
                stored in browser storage or cookies.
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-foreground">How We Use Information</h2>
            <ul className="mt-3 list-disc space-y-2 pl-6">
              <li>Provide, secure, and maintain your Tara account.</li>
              <li>Save and show your conversations and uploaded files.</li>
              <li>Keep your credit balance and charge for what you use.</li>
              <li>Respond to feedback, support requests, and bug reports.</li>
              <li>Improve product reliability, usability, and security.</li>
              <li>Prevent abuse, unauthorized access, fraud, and data loss.</li>
              <li>Comply with legal, tax, accounting, and operational obligations.</li>
            </ul>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-foreground">How We Share Information</h2>
            <p className="mt-3">
              We do not sell your workspace content. We share information only
              when needed to operate Tara, including with:
            </p>
            <ul className="mt-3 list-disc space-y-2 pl-6">
              <li>Hosting and database providers.</li>
              <li>
                AI model providers, which process your messages, files, and what
                Tara looks up for you, so that Tara can answer. A few free models,
                marked &ldquo;Trains on your chats&rdquo; in Settings, Models, also use
                all of this to train AI. That happens only in chats where you
                choose one of them. Accounts that have used a connected Google
                service cannot use these models.
              </li>
              <li>Authentication, security, rate-limiting, and analytics providers.</li>
              <li>Payment providers, when you buy credit.</li>
              <li>Issue tracking or support tools when you submit feedback.</li>
              <li>Legal authorities when required by law or to protect rights and safety.</li>
            </ul>
          </section>

          <section id="google">
            <h2 className="text-xl font-semibold text-foreground">Google Services You Connect</h2>
            <p className="mt-3">
              Signing in to Tara with Google gives Tara no access to your email,
              files, or calendar. You can choose to connect Google services in
              the Connectors app. Each one is connected separately, on
              Google&apos;s own page, with your own Google account.
            </p>
            <p className="mt-3">What Tara can access, only for the services you connect:</p>
            <ul className="mt-3 list-disc space-y-2 pl-6">
              <li>Docs, Sheets, and Slides: read and edit your documents, spreadsheets, and presentations.</li>
              <li>Calendar: see your calendars and free times, and view and change events.</li>
              <li>Tasks: see, add, and change your tasks.</li>
              <li>Contacts: look up your contacts, your organization&apos;s directory, and your basic profile.</li>
              <li>Colab: run code on your own Colab machines.</li>
            </ul>
            <p className="mt-3">
              <span className="font-medium text-foreground">How it is used.</span>{" "}
              Tara uses this data only to do what you ask, such as answering a
              question about your calendar or editing a document. Tara asks you
              before it makes a change in a connected service.
            </p>
            <p className="mt-3">
              <span className="font-medium text-foreground">How it is shared.</span>{" "}
              To answer you, the parts Tara looks up are sent to the AI model
              provider that writes the reply, and are handled by our hosting and
              database providers. We do not sell this data, use it for
              advertising, or use it, or allow it to be used, to train
              general AI models. Once you use a connected Google service, your
              account cannot use the models that train on chats, or send chats to
              an AI gateway other than Tara&apos;s.
            </p>
            <p className="mt-3">
              <span className="font-medium text-foreground">How it is stored.</span>{" "}
              Data travels over encrypted connections (HTTPS), and
              Google&apos;s sign-in keys are encrypted. What Tara looks up, or a
              shortened part of it, is kept in the conversation where you asked,
              so you can return to it. We do not make a copy of your
              documents, calendar, or contacts.
            </p>
            <p className="mt-3">
              <span className="font-medium text-foreground">Who can see it.</span>{" "}
              Our staff do not read it, unless you agree to it for support, or it
              is needed for security or required by law.
            </p>
            <p className="mt-3">
              <span className="font-medium text-foreground">Your control.</span>{" "}
              Disconnect a service in Connectors at any time, and Tara deletes its
              sign-in keys. You can also remove Tara in your{" "}
              <a className="text-accent hover:underline" href="https://myaccount.google.com/permissions">
                Google Account settings
              </a>
              . To have conversations that hold Google data erased, write to the
              address below.
            </p>
            <p className="mt-3">
              Tara&apos;s use of information received from Google APIs, including
              Google Workspace scopes, will adhere to the{" "}
              <a className="text-accent hover:underline" href="https://developers.google.com/terms/api-services-user-data-policy">
                Google API Services User Data Policy
              </a>
              , including the Limited Use requirements.
            </p>
            <p className="mt-3">
              You can check this yourself:{" "}
              <a className="text-accent hover:underline" href="https://github.com/taraspace/tara-v2/blob/main/SECURITY.md">
                our source code is public
              </a>
              , with a list of where each promise is kept.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-foreground">Data Retention</h2>
            <p className="mt-3">
              We keep account and workspace information while your account is
              active or as needed to provide the service. Security, and support records may be retained longer when
              needed for fraud prevention, accounting, dispute handling, legal
              compliance, or service integrity.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-foreground">Security</h2>
            <p className="mt-3">
              We use reasonable technical and organizational safeguards,
              including authenticated sessions, authorization checks, rate
              limiting, encryption of saved sign-in keys, and permission checks
              on uploaded files. Tara uses Google sign-in, so protect access to your
              Google account and devices. No system is perfectly secure.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-foreground">Your Choices And Rights</h2>
            <p className="mt-3">
              Depending on where you live, you may have rights to access,
              correct, delete, export, or object to certain uses of your
              personal information. You may also request information about
              categories of data collected and shared. To make a request,
              contact us using the contact information below.
            </p>
            <p className="mt-3">
              We may need to verify your identity before fulfilling a request.
              Some records may be retained when required for security, legal,
              fraud prevention, payment, or accounting reasons.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-foreground">Children</h2>
            <p className="mt-3">
              Tara is not intended for children under 13. Do not use Tara if you
              are under 13. If we learn that a child under 13 has provided
              personal information, we will take appropriate steps to delete it.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-foreground">Changes</h2>
            <p className="mt-3">
              We may update this Privacy Policy as Tara changes. The updated
              date above shows when this policy was last revised.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-foreground">Contact</h2>
            <p className="mt-3">
              For privacy questions or requests, contact TaraSpace at{" "}
              <a className="text-accent hover:underline" href="mailto:contact@taraspace.space">
                contact@taraspace.space
              </a>
              .
            </p>
          </section>
        </div>
      </article>
    </MarketingPageShell>
  );
}
