export {
  collectAnswerItems,
  initAnswersAppendix,
  maxTablePairsForFontPt,
  normalizeObjectiveKey,
  PAIRS_MAX,
  renderAppendixHtml,
  syncAnswersAppendix,
  type AnswerItem,
  type AppendixRenderOptions,
} from "./answers-appendix.js";
export {
  ANSWER_BLOCK_SELECTOR,
  documentHasAnswerBlocks,
  hasAnswerBlocksInContent,
  printAnswerModeFromPref,
  type PrintAnswerMode,
} from "./answers-detect.js";
export { initQuestionFolds } from "./question-fold.js";
export {
  ANSWERS_DEFAULT_KEY,
  DEFAULT_ANSWERS,
  readAnswers,
  type AnswerMode,
} from "./reader-prefs.js";
