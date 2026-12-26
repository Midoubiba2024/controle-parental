-- =============================================================================
-- Idée 11 : catégorie de filtrage « Assistants IA » (ChatGPT, Gemini, Character.AI…).
-- Aucun préréglage ne la coche : le parent choisit. Une application enfant plus ancienne
-- ne la connaît pas et ne bloque rien de plus. ADDITIF, ré-exécutable.
-- =============================================================================
alter type app.filter_category add value if not exists 'ai_assistants';
