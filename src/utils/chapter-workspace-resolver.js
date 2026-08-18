const { chapterNumber } = require('./chapter-file-manager');

function latestExistingChapter(chapterFiles = [], canvasFiles = []) {
    const completed = chapterFiles.map(chapterNumber).filter(Boolean);
    const canvases = canvasFiles.map(chapterNumber).filter(Boolean);
    return Math.max(1, ...completed, ...canvases);
}

module.exports = { latestExistingChapter };
