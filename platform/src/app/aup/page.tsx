import { LegalShell, LegalH, LegalP } from '@/components/legal';

export const metadata = {
  title: 'Acceptable Use Policy — IamHujju',
  description: 'The rules for what you may generate and how you may use the IamHujju AI gateway.',
};

export default function AupPage() {
  return (
    <LegalShell title="Acceptable Use Policy" updated="December 3, 2026">
      <LegalP>
        This Acceptable Use Policy (&ldquo;AUP&rdquo;) forms part of the{' '}
        <a href="/terms" className="font-semibold text-leaf-deep hover:underline dark:text-leaf">Terms &amp; Conditions</a> and governs what
        you may do with IamHujju at iamhujju.com (the &ldquo;Service&rdquo;). It applies to every use of the Service — Playground,
        API, and any future interface. Violations may result in rate-limiting, suspension, or termination of your account.
      </LegalP>

      <div>
        <LegalH>1. Prohibited content</LegalH>
        <LegalP>
          You must not use the Service to create, store, or distribute: content that is illegal under Indian law or the law applicable to
          you; sexually explicit content involving minors (absolute zero tolerance, reported to authorities); non-consensual intimate
          imagery or deepfakes of real people; content that promotes violence, terrorism, or hatred against protected groups; malware,
          phishing kits, or instructions for carrying out attacks; or content that infringes any copyright, trademark, patent, privacy, or
          other right of any third party.
        </LegalP>
      </div>

      <div>
        <LegalH>2. Prohibited conduct</LegalH>
        <LegalP>
          You must not: circumvent or attempt to circumvent rate limits, quotas, plan tiers, or billing; share, resell, or sub-license your
          account or API keys to third parties as a standalone service; scrape, probe, load-test, or otherwise disrupt the Service or its
          infrastructure; reverse engineer upstream provider models accessible through the Service; create multiple or automated accounts to
          exploit free grants; misrepresent AI-generated content as human work where disclosure is legally required; or use the Service in
          any manner that violates the terms of the upstream AI providers whose models we serve.
        </LegalP>
      </div>

      <div>
        <LegalH>3. API and automation use</LegalH>
        <LegalP>
          API keys are issued per account and are non-transferable. Keep them secret; you are responsible for all usage under your keys. If
          you build a product on the Service, your end users must also comply with this AUP, and you are responsible for their use of your
          integration. We may throttle or suspend keys whose traffic patterns endanger service stability or indicate abuse.
        </LegalP>
      </div>

      <div>
        <LegalH>4. Enforcement</LegalH>
        <LegalP>
          We may investigate suspected violations, and may rate-limit, suspend, or terminate accounts, and revoke keys, where we reasonably
          believe this AUP has been breached. Where the balance permits, remaining prepaid tokens are refundable at our discretion when an
          account is terminated for cause. We may report illegal content to the appropriate authorities.
        </LegalP>
      </div>

      <div>
        <LegalH>5. Reporting and contact</LegalH>
        <LegalP>
          To report a violation of this AUP, email{' '}
          <a href="mailto:huzaifakazi1991@gmail.com" className="font-semibold text-leaf-deep hover:underline dark:text-leaf">huzaifakazi1991@gmail.com</a>{' '}
          with details and, where possible, the request ID or timestamp. We review every report.
        </LegalP>
      </div>
    </LegalShell>
  );
}
