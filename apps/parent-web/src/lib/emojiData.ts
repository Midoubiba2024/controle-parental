/* =============================================================================
   Émojis proposés au parent quand il écrit à son enfant (panneau « Ajouter un émoji »).
   Fichier de DONNÉES, sans import : essayé par scripts/test-logic-emojis.mjs. Le titre de
   chaque groupe est dans le catalogue (emoji.groups.<id>).

   Choix de la liste :
     - des émojis anciens (Unicode 12 au plus, 2019) : ils s'affichent sur le téléphone de
       l'enfant comme sur un ordinateur qui n'est plus tout neuf ;
     - aucun drapeau (Windows ne les dessine pas : on y lirait deux lettres) ni émoji
       composé de plusieurs personnes (dessin différent d'un appareil à l'autre). Le clavier
       du téléphone ou de l'ordinateur les propose toujours, et ils sont envoyés entiers ;
     - un seul signe par entrée ; \uFE0F demande le dessin en couleur aux signes qui ont
       aussi une forme « texte » (cœur, soleil, flèches…).
   ============================================================================= */

const group = <Id extends string>(id: Id, emojis: string) => ({ id, emojis: emojis.split(" ") as readonly string[] });

export const EMOJI_GROUPS = [
  group("faces", "😀 😃 😄 😁 😆 😅 😂 🤣 😊 🙂 😉 😍 🥰 😘 😋 😜 🤗 🤔 😎 🤩 🥳 😇 😴 😮 😳 😢 😭 😡 😱 🤒 🤧 🙄"),
  group("gestures", "👍 👎 👌 ✌\uFE0F 🤞 👏 🙌 🙏 💪 👋 🤝 ✋ 👉 👈 👆 👇 ☝\uFE0F ✊ 👊 🤙 🤟 🙋 🤷 🙅"),
  group("hearts", "❤\uFE0F 🧡 💛 💚 💙 💜 🖤 🤍 💕 💖 💗 💓 💞 💘 💝 💔"),
  group("family", "👪 👩 👨 👧 👦 👶 👵 👴 🏠 🏫 🎒 📚 📖 ✏\uFE0F 📝 🚌 🚗 🚲 ⏰ 🛏\uFE0F 🛁 🍽\uFE0F 📱 🔑"),
  group("activities", "⚽ 🏀 🎾 🏊 🚴 🛹 🎮 🧩 🎲 🎯 🎨 🎵 🎸 🎹 🎤 🎬 📺 📷 🎉 🎂 🎁 🎈 🏆 🥇"),
  group("nature", "🐶 🐱 🐰 🐻 🐼 🦊 🐴 🦄 🐥 🐢 🐬 🦋 🐞 🌳 🌸 🌻 🌈 ☀\uFE0F 🌙 ⭐ ☁\uFE0F 🌧\uFE0F ❄\uFE0F ⛄"),
  group("food", "🍎 🍌 🍓 🍇 🍉 🥕 🥦 🍞 🧀 🍝 🍕 🍔 🍟 🥗 🍚 🍳 🥞 🍪 🍫 🍬 🍦 🍰 🥛 💧"),
  group("signs", "✅ ❌ ❓ ❗ ⚠\uFE0F 🚫 🆗 💯 ✨ 🔥 ⚡ 💤 👀 🔔 🔕 ⏳ 🕐 📍 🔒 🔓 ➡\uFE0F ⬅\uFE0F ⬆\uFE0F ⬇\uFE0F"),
] as const;

export type EmojiGroupId = (typeof EMOJI_GROUPS)[number]["id"];
