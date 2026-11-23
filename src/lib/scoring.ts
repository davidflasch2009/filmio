import type { Answer, Film } from "../types"

const LEGACY_QUESTIONS: string[] = [
  "Ist die Zeit verflogen?",
  "Hat er dich durchgehend gehalten (nie abgeschweift)?",
  "Warst du ganz drin, die Welt um dich vergessen?",
  "Mit den Figuren mitgefiebert?",
  "Emotional gepackt (gelacht/geweint/gezittert)?",
  "Ein Wow-Moment, der hängenbleibt?",
  "Hat er dich nach dem Abspann noch beschäftigt?",
  "War er besser als erwartet?",
  "Hat er dir echt was gegeben (Gedanke/Erlebnis)?",
  "Hättest du sofort weitergeschaut?",
  "War die Optik ein Highlight?",
  "Hat Ton/Musik dich reingezogen?",
  "War das Ende wirklich befriedigend?",
  "Jemandem aktiv ans Herz legen?",
  "Nochmal schauen?",
]

export const QUESTIONS: string[] = [
  "Ist die Zeit verflogen?",
  "Hat dir gefallen, wie die Geschichte erzählt wurde?",
  "Gab es Momente, in denen du ganz in die Welt des Films eingetaucht bist?",
  "Hast du mit den Figuren mitgefiebert?",
  "Hat dich der Film emotional gepackt?",
  "Ist dir eine Szene besonders im Kopf geblieben?",
  "Hat dich der Film nach dem Abspann noch beschäftigt?",
  "War der Film besser, als du erwartet hast?",
  "Hat die Handlung für dich Sinn ergeben?",
  "Hättest du am liebsten gleich weitergeschaut?",
  "Hat dir die Optik besonders gut gefallen?",
  "Haben dich Musik oder Geräusche in den Film hineingezogen?",
  "Warst du mit dem Ende zufrieden?",
  "Würdest du den Film weiterempfehlen?",
  "Würdest du den Film noch mal schauen?",
]

export function questionsFor(film: Pick<Film, "questionVersion">): string[] {
  return film.questionVersion === 2 ? QUESTIONS : LEGACY_QUESTIONS
}

// Erzählweise, Eintauchen in einzelnen Momenten und Handlungslogik werden neu erfragt.
export function hasComparableAnswer(film: Pick<Film, "questionVersion">, index: number): boolean {
  return film.questionVersion === 2 || ![1, 2, 8].includes(index)
}

/** Erklärung zu jeder Frage (gleiche Reihenfolge) – hinter dem „i“ im Fragebogen. */
export const QUESTION_HELP: string[] = [
  "Hast du kaum auf die Uhr oder aufs Handy geschaut? Ja, wenn sich der Film kürzer angefühlt hat, als er war – Nein, wenn er sich gezogen hat.",
  "Denk daran, wie sich die Geschichte entfaltet hat. Haben dir zum Beispiel der Aufbau oder der Wechsel zwischen Figuren gefallen?",
  "Ein einzelner Moment reicht für ein Ja. Gab es eine Szene, bei der du dich wie mitten im Film gefühlt hast?",
  "Waren dir die Hauptfiguren wichtig – hast du gehofft, dass es für sie gut ausgeht? Nein, wenn sie dir egal waren.",
  "Hat der Film ein echtes Gefühl ausgelöst – lautes Lachen, Tränen, Gänsehaut oder Anspannung? Welches, ist egal, Hauptsache spürbar.",
  "Gibt es eine Szene, ein Bild oder eine Wendung, an die du dich noch lange erinnern wirst?",
  "Hast du danach noch über den Film nachgedacht, darüber geredet oder Erklärungen und Hintergründe gesucht?",
  "Vergleich mit deiner Erwartung vorher: Ja = positiv überrascht, Neutral = genau so gut wie gedacht, Nein = enttäuscht.",
  "Konntest du nachvollziehen, warum die Dinge passiert sind? Auch eine erfundene Welt kann nach ihren eigenen Regeln stimmig sein.",
  "Würdest du sitzen bleiben, wenn jetzt direkt ein zweiter Teil starten würde? Ja, wenn du mehr von dieser Welt und den Figuren willst.",
  "Bilder, Kamera, Farben, Effekte, Kulissen: Ist dir das positiv aufgefallen? Neutral, wenn es ordentlich, aber unauffällig war.",
  "Musik, Soundtrack, Geräusche: Haben sie die Stimmung getragen oder hast du sie noch im Ohr? Neutral, wenn sie dir nicht weiter aufgefallen sind.",
  "Hat das Ende gepasst und dich zufrieden zurückgelassen? Auch ein offenes Ende kann Ja sein. Nein, wenn es dich geärgert hat oder überhastet war.",
  "Denk an jemanden, der solche Filme mag. Würdest du dieser Person empfehlen, ihn anzuschauen?",
  "Würdest du ihn dir irgendwann wieder ansehen, zum Beispiel mit jemandem, der ihn noch nicht kennt?",
]

// Ja = 1, Neutral = 0.5, Nein = 0.
// Sterne = runde( Punkte / 15 * 5 auf nächste 0.5 ), min 0.5, max 5.0
export function scoreFromAnswers(answers: Answer[]): number {
  const points = answers.reduce(
    (s, a) => s + (a === "ja" ? 1 : a === "neutral" ? 0.5 : 0), 0)
  const raw = (points / QUESTIONS.length) * 5
  return Math.min(5, Math.max(0.5, Math.round(raw * 2) / 2))
}
