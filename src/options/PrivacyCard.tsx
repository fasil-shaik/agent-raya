// Settings > Data > Privacy: Raya sends no analytics and no usage counts, so there is nothing to switch.
import { t } from '@src/ui/i18n';
import { SettingsCard } from './SettingsCard';

export const PRIVACY_URL = 'https://github.com/fasil-shaik/agent-raya/blob/HEAD/PRIVACY.md';

export function PrivacyCard() {
  return (
    <SettingsCard title={t('privacy.title')} className="flex flex-col gap-4">
      <p className="text-sm leading-relaxed">{t('privacy.none')}</p>
      <a className="self-start text-sm text-nb-accent underline" href={PRIVACY_URL} target="_blank" rel="noreferrer">
        {t('privacy.policy')}
      </a>
    </SettingsCard>
  );
}
