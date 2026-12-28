// Ported from Nash0984/jawnarch/lib/domain-contracts/source/languageOptions.ts

/**
 * BCP-47 language options and the languages supported by the JAWN UI.
 * This is a browser/server-neutral contract shared by portal and IEE.
 */
export const BCP47_LANGUAGE_OPTIONS = [
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Spanish (Español)' },
  { code: 'zh', label: 'Chinese (中文)' },
  { code: 'vi', label: 'Vietnamese (Tiếng Việt)' },
  { code: 'ko', label: 'Korean (한국어)' },
  { code: 'tl', label: 'Tagalog / Filipino' },
  { code: 'ar', label: 'Arabic (العربية)' },
  { code: 'fr', label: 'French (Français)' },
  { code: 'ht', label: 'Haitian Creole (Kreyòl ayisyen)' },
  { code: 'pt', label: 'Portuguese (Português)' },
  { code: 'ru', label: 'Russian (Русский)' },
  { code: 'am', label: 'Amharic (አማርኛ)' },
  { code: 'so', label: 'Somali (Soomaali)' },
  { code: 'km', label: 'Khmer (ភាសាខ្មែរ)' },
  { code: 'hmn', label: 'Hmong' },
] as const;

export type BCP47LanguageCode = (typeof BCP47_LANGUAGE_OPTIONS)[number]['code'];

export const BCP47_CODE_TO_LABEL: Record<string, string> = Object.fromEntries(
  BCP47_LANGUAGE_OPTIONS.map(({ code, label }) => [code, label]),
);

export const UI_SUPPORTED_LANGUAGES = [
  'en', 'es', 'zh', 'ko', 'vi', 'ht', 'ar', 'fr', 'pt', 'ru', 'so', 'tl',
] as const;
export type UISupportedLanguage = (typeof UI_SUPPORTED_LANGUAGES)[number];

export function normaliseToBcp47(value: string): string {
  const LEGACY_MAP: Record<string, string> = {
    english: 'en', spanish: 'es', french: 'fr', chinese: 'zh', korean: 'ko',
    vietnamese: 'vi', tagalog: 'tl', arabic: 'ar', portuguese: 'pt',
    russian: 'ru', amharic: 'am', somali: 'so', hmong: 'hmn', haitian: 'ht',
    other: 'und',
  };
  const normalised = value.toLowerCase().trim();
  return LEGACY_MAP[normalised] ?? value;
}
