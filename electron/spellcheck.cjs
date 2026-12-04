const SPELLCHECK_LANGUAGES = ['en-US', 'es'];

function configureSpellcheck({ session, platform }) {
  session.setSpellCheckerEnabled(true);
  const languages = SPELLCHECK_LANGUAGES.filter((language) =>
    session.availableSpellCheckerLanguages.includes(language)
  );
  if (!languages.length && platform !== 'darwin') {
    throw new Error('No supported Hunspell dictionaries are available.');
  }
  if (languages.length) {
    session.setSpellCheckerLanguages(languages);
  }
}

function registerSpellcheck({ ipcMain, assertMainFrame }) {
  const checkSender = (event) => assertMainFrame(event, 'Spellcheck');
  const validateWord = (word) => {
    if (typeof word !== 'string' || !word.trim() || word.length > 256) {
      throw new Error('Invalid spelling word.');
    }
    return word;
  };

  ipcMain.handle('spellcheck:listWords', async (event) => {
    checkSender(event);
    return event.sender.session.listWordsInSpellCheckerDictionary();
  });
  ipcMain.handle('spellcheck:addWord', async (event, word) => {
    checkSender(event);
    const validWord = validateWord(word);
    return event.sender.session.addWordToSpellCheckerDictionary(validWord);
  });
  ipcMain.handle('spellcheck:removeWord', async (event, word) => {
    checkSender(event);
    const validWord = validateWord(word);
    return event.sender.session.removeWordFromSpellCheckerDictionary(validWord);
  });
  ipcMain.handle('spellcheck:replace', async (event, suggestion) => {
    checkSender(event);
    const validSuggestion = validateWord(suggestion);
    event.sender.replaceMisspelling(validSuggestion);
  });
}

module.exports = { configureSpellcheck, registerSpellcheck };
