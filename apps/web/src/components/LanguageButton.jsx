import { useLocale } from '../lib/LocaleContext.jsx';

/** Switches the language on pages without the workspace header. */
export function LanguageButton() {
  const { locale, setLocale } = useLocale();
  const next = locale === 'ar' ? 'en' : 'ar';
  return <button type="button" className="language-button" lang={next} data-no-translate onClick={() => setLocale(next)}>{next === 'ar' ? 'العربية' : 'English'}</button>;
}
