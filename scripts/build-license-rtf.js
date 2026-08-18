const fs = require('fs');
const path = require('path');

const source = path.join(__dirname, '..', 'build', 'license.txt');
const target = path.join(__dirname, '..', 'build', 'license.rtf');

function rtfEscape(text) {
    let output = '';
    for (let index = 0; index < text.length; index += 1) {
        const code = text.charCodeAt(index);
        const character = text[index];

        if (character === '\r') continue;
        if (character === '\n') {
            output += '\\par\n';
        } else if (character === '\\' || character === '{' || character === '}') {
            output += `\\${character}`;
        } else if (code >= 0x20 && code <= 0x7e) {
            output += character;
        } else {
            const signedCode = code > 0x7fff ? code - 0x10000 : code;
            output += `\\u${signedCode}?`;
        }
    }
    return output;
}

const plainText = fs.readFileSync(source, 'utf8').replace(/^\uFEFF/, '');
const rtf = [
    '{\\rtf1\\ansi\\ansicpg936\\deff0\\uc1',
    '{\\fonttbl{\\f0\\fnil\\fcharset134 Microsoft YaHei;}}',
    '\\viewkind4\\pard\\sa120\\sl276\\slmult1\\f0\\fs20',
    rtfEscape(plainText),
    '}'
].join('\n');

fs.writeFileSync(target, rtf, 'ascii');
console.log(`Generated Unicode installer license: ${target}`);
