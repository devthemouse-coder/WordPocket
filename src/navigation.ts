import type { Difficulty, Language } from './types'
export type Page = 'home' | 'settings' | 'account' | 'study' | 'words' | 'detail' | 'notebook'
export type WordFilter = 'all' | 'favorite' | 'studied' | 'unstudied'
export type Purpose = 'all' | 'exam' | 'conversation' | 'business'
export interface Route { page: Page; id?: string; filter?: WordFilter; purpose?: Purpose; language?: Language; difficulty?: Difficulty; topic?: string }

export function parseRoute(hash: string): Route {
  const [path, query = ''] = hash.replace(/^#\/?/, '').split('?')
  const params = new URLSearchParams(query)
  if (!path || path === 'home') return { page: 'home' }
  if (path === 'settings' || path === 'account' || path === 'study') return { page: path }
  if (path === 'words') {
    const filter = params.get('filter')
    return { page: 'words', filter: filter === 'favorite' || filter === 'studied' || filter === 'unstudied' ? filter : 'all' }
  }
  if (path === 'notebook') {
    const purpose = params.get('purpose')
    const language = params.get('language')
    const difficulty = params.get('difficulty')
    const topic = params.get('topic')
    return {
      page: 'notebook',
      ...(purpose === 'exam' || purpose === 'conversation' || purpose === 'business' ? { purpose } : {}),
      ...(language === 'en' || language === 'ja' || language === 'ko' ? { language } : {}),
      ...(difficulty === 'beginner' || difficulty === 'intermediate' || difficulty === 'unspecified' ? { difficulty } : {}),
      ...(topic && ['food', 'school', 'people', 'feelings', 'daily', 'nature'].includes(topic) ? { topic } : {})
    }
  }
  if (path.startsWith('word/')) {
    try { return { page: 'detail', id: decodeURIComponent(path.slice(5)) } } catch { return { page: 'home' } }
  }
  return { page: 'home' }
}
export function routeHash(route: Route): string {
  if (route.page === 'detail') return `#/word/${encodeURIComponent(route.id ?? '')}`
  if (route.page === 'words' && route.filter && route.filter !== 'all') return `#/words?filter=${route.filter}`
  if (route.page === 'notebook') {
    const params = new URLSearchParams()
    if (route.purpose && route.purpose !== 'all') params.set('purpose', route.purpose)
    if (route.language) params.set('language', route.language)
    if (route.difficulty) params.set('difficulty', route.difficulty)
    if (route.topic) params.set('topic', route.topic)
    const query = params.toString()
    return `#/notebook${query ? `?${query}` : ''}`
  }
  return `#/${route.page}`
}
