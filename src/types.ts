export type Language = 'en' | 'ja' | 'ko'
export type UiLanguage = 'ko' | 'en' | 'ja'
export type Difficulty = 'beginner' | 'intermediate' | 'unspecified'
export type StudyPurpose = 'exam' | 'conversation' | 'business'
export interface SenseExample { text: string; translation: string }
export interface RelatedWord { term: string; note?: string }
export interface Sense {
  partOfSpeech: string
  meaning: string
  explanation?: string
  examples?: SenseExample[]
  synonyms?: RelatedWord[]
  antonyms?: RelatedWord[]
  expressions?: RelatedWord[]
}
export interface ExamEvidence { exam: string; year: number; reference: string }
export interface Word {
  id: string
  language: Language
  term: string
  reading: string
  pronunciation: string
  meaning: string
  partOfSpeech: string
  example: string
  exampleTranslation: string
  difficulty: Difficulty
  topic: string
  source: string
  reviewStatus: string
  version: number
  purposes?: StudyPurpose[]
  additionalMeanings?: string[]
  synonyms?: string[]
  pronunciationIPA?: string
  speechLanguage?: string
  senses?: Sense[]
  sourceVerification?: 'unverified' | 'verified'
  sourceUrl?: string
  translationSourceUrl?: string
  meaningLanguage?: UiLanguage
  examEvidence?: ExamEvidence[]
}
export interface Settings {
  uiLanguage: UiLanguage
  language: Language
  dailyGoal: number
  duration: number
  difficulty: 'all' | Difficulty
  topic: string
  purpose?: 'all' | StudyPurpose
  theme: 'default' | 'dark' | 'comfortable'
  font: 'system' | 'noto-kr' | 'pretendard' | 'noto-jp'
  fontSize: 'small' | 'medium' | 'large'
}
export interface PersonalNotes { meanings: string; synonyms: string; context: string; paraphrase: string }
export interface RecordEntry {
  attempts: number; remembered: number; lastStudied: string; favorite: boolean
  notes?: PersonalNotes
  mastery?: 'known' | 'again'
  nextReview?: string
}
export interface DayPlan { date: string; language: Language; assigned: string[]; queue: string[]; completed: string[] }
export interface State {
  version: number
  settings: Settings
  records: Record<string, RecordEntry>
  plans: Record<string, DayPlan>
  studyDates: string[]
  customWords: Word[]
}
