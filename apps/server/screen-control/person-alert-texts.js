// SPDX-License-Identifier: AGPL-3.0-only
// What the computer's notification says, in the language of the person's Noyau.
const TEXTS = {
  en: {
    agent: "An agent", confirm: "{name} is waiting for your approval.", plan: "{name} is waiting for you to approve its plan.", ask: "{name} needs you on the screen.",
    captcha: "{name} has a captcha for you to solve.", enable: "{name} wants to control this computer.", setup: "{name} is waiting for this computer to be set up.",
    question: "{name} has a question for you.", kept: "The screen is still yours: give it back so {name} can go on.", test: "Notifications of this computer work.",
  },
  fr: {
    agent: "Un agent", confirm: "{name} attend votre accord.", plan: "{name} attend que vous validiez son plan.", ask: "{name} a besoin de vous à l’écran.",
    captcha: "{name} a un captcha à vous faire résoudre.", enable: "{name} demande à contrôler cet ordinateur.", setup: "{name} attend que cet ordinateur soit configuré.",
    question: "{name} a une question pour vous.", kept: "Vous avez encore la main : rendez l’écran pour que {name} continue.", test: "Les notifications de cet ordinateur fonctionnent.",
  },
  es: {
    agent: "Un agente", confirm: "{name} espera tu aprobación.", plan: "{name} espera que apruebes su plan.", ask: "{name} te necesita en la pantalla.",
    captcha: "{name} tiene un captcha para que lo resuelvas.", enable: "{name} quiere controlar este ordenador.", setup: "{name} espera que se configure este ordenador.",
    question: "{name} tiene una pregunta para ti.", kept: "La pantalla sigue siendo tuya: devuélvela para que {name} continúe.", test: "Las notificaciones de este ordenador funcionan.",
  },
  de: {
    agent: "Ein Agent", confirm: "{name} wartet auf deine Zustimmung.", plan: "{name} wartet darauf, dass du den Plan genehmigst.", ask: "{name} braucht dich am Bildschirm.",
    captcha: "{name} hat ein Captcha für dich.", enable: "{name} möchte diesen Computer steuern.", setup: "{name} wartet darauf, dass dieser Computer eingerichtet wird.",
    question: "{name} hat eine Frage an dich.", kept: "Der Bildschirm gehört noch dir: gib ihn zurück, damit {name} weitermacht.", test: "Die Benachrichtigungen dieses Computers funktionieren.",
  },
};

export const ALERT_LANGUAGES = Object.keys(TEXTS);

export function alertText(kind, { language = "en", name = "", detail = "" } = {}) {
  const texts = TEXTS[language] || TEXTS.en;
  const sentence = (texts[kind] || texts.ask).replace("{name}", () => name || texts.agent);
  return { title: "Noyau", body: detail ? `${sentence} ${detail}` : sentence };
}
