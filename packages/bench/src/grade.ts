import type { Lang } from '@plumb/corpus'
import { fold } from './text.ts'

/**
 * Mechanical grading. Answer keys are numbers, codes and names that read the
 * same in every language, so no second model is asked to judge a first one.
 *
 *   key    := option ('|' option)*      any option may match
 *   option := term ('&' term)*          every term must match
 *   term   := num:<n> | tel:<digits> | text:<folded text>
 */

/**
 * Words an answer may use in place of a small numeral, folded, by language.
 * They are kept apart because folding makes some collide: the Yoruba word for
 * work and the Igbo word for five both fold to "ise".
 */
export const NUMBER_WORDS: Record<Lang, Record<string, string[]>> = {
  en: { '0': ['zero'], '2': ['two'], '3': ['three'], '4': ['four'], '5': ['five'], '6': ['six'], '7': ['seven'], '14': ['fourteen'], '15': ['fifteen'], '16': ['sixteen'], '18': ['eighteen'], '20': ['twenty'], '24': ['twenty four', 'twenty-four'], '30': ['thirty'], '45': ['forty five', 'forty-five'], '60': ['sixty'], '90': ['ninety'] },
  pcm: { '2': ['tu'], '3': ['tiri'], '4': ['foh'], '5': ['faif'] },
  yo: { '1': ['eekan', 'okan'], '2': ['meji', 'eemeji'], '3': ['meta', 'eemeta'], '4': ['merin', 'eemerin'], '5': ['marun', 'eemarun'], '6': ['mefa', 'eemefa'], '7': ['meje'], '14': ['merinla'], '15': ['meedogun'], '16': ['merindinlogun'], '18': ['mejidinlogun'], '20': ['ogun'], '24': ['merinlelogun'], '30': ['ogbon'], '45': ['marundinlaadota'], '60': ['ogota'], '90': ['aadorun'] },
  ig: { '1': ['otu'], '2': ['abuo'], '3': ['ato'], '4': ['ano'], '5': ['ise'], '6': ['isii'], '7': ['asaa'], '14': ['iri na ano'], '15': ['iri na ise'], '16': ['iri na isii'], '18': ['iri na asato'], '20': ['iri abuo'], '24': ['iri abuo na ano'], '30': ['iri ato'], '45': ['iri ano na ise'], '60': ['iri isii'], '90': ['iri itoolu'] },
  ha: { '1': ['daya'], '2': ['biyu'], '3': ['uku'], '4': ['hudu'], '5': ['biyar'], '6': ['shida'], '7': ['bakwai'], '14': ['sha hudu'], '15': ['sha biyar'], '16': ['sha shida'], '18': ['sha takwas'], '20': ['ashirin'], '24': ['ashirin da hudu'], '30': ['talatin'], '45': ["arba'in da biyar"], '60': ['sittin'], '90': ["casa'in"] },
}

function numbersIn(folded: string): Set<string> {
  const out = new Set<string>()
  for (const m of folded.matchAll(/\d[\d,]*(?:\.\d+)?/g)) {
    const raw = m[0].replace(/,/g, '')
    const n = Number(raw)
    if (Number.isFinite(n)) out.add(String(n))
  }
  return out
}

function matchTerm(term: string, folded: string, lang: Lang): boolean {
  const at = term.indexOf(':')
  const type = term.slice(0, at)
  const value = term.slice(at + 1)
  if (type === 'text') return folded.includes(fold(value))
  if (type === 'tel') {
    const joined = folded.replace(/(?<=\d)[\s\-.()]+(?=\d)/g, '')
    const local = value.replace(/^0/, '')
    const pattern = new RegExp(`(?<!\\d)(?:234|0)?${local}(?!\\d)`)
    return pattern.test(joined) || pattern.test(folded)
  }
  if (type === 'num') {
    if (numbersIn(folded).has(String(Number(value)))) return true
    const spelled = [...(NUMBER_WORDS.en[value] ?? []), ...(lang === 'en' ? [] : NUMBER_WORDS[lang][value] ?? [])]
    return spelled.some((w) => new RegExp(`(?<![a-z])${w}(?![a-z])`).test(folded))
  }
  throw new Error(`Unknown answer-key term: ${term}`)
}

export function grade(answer: string, key: string, lang: Lang = 'en'): boolean {
  const folded = fold(answer)
  return key.split('|').some((option) => option.split('&').every((term) => matchTerm(term, folded, lang)))
}

/** Multiple choice: the first standalone option letter in the reply. */
export function gradeChoice(answer: string, letter: string): boolean {
  const m = answer.toUpperCase().match(/(?<![A-Z])([A-D])(?![A-Z])/)
  return m?.[1] === letter
}
