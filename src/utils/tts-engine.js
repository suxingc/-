// 小说朗读 TTS 引擎（msedge-tts，微软神经网络语音，甜美音色）
// 渲染进程直接 require 本模块（本项目渲染层已开启 Node 集成）
const fs = require('fs');
const path = require('path');
const os = require('os');
const { MsEdgeTTS, OUTPUT_FORMAT } = require('msedge-tts');

const VOICES = [
    { id: 'zh-CN-XiaoxiaoNeural', name: '晓晓 · 温暖甜美（推荐小说）' },
    { id: 'zh-CN-XiaoyiNeural', name: '晓伊 · 活泼俏皮' },
    { id: 'zh-CN-YunxiaNeural', name: '云夏 · 可爱少年' },
    { id: 'zh-CN-YunxiNeural', name: '云希 · 阳光少年' },
    { id: 'zh-CN-YunyangNeural', name: '云扬 · 沉稳男声' },
    { id: 'en-US-AriaNeural', name: 'Aria · 英文女声' }
];

const MP3_FORMAT = OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3;

/**
 * 长文本分段：按段落/句号切分，单段不超过 maxLen 字符。
 * 注意：edge 服务单请求安全上限约 3000 字符，默认 2500 留余量。
 * 纯函数，便于测试。
 */
function splitForTts(text, maxLen = 2500) {
    const clean = String(text || '').replace(/\r\n/g, '\n').trim();
    if (!clean) return [];
    // 先按段落切
    const paragraphs = clean.split(/\n{1,}/).map(p => p.trim()).filter(Boolean);
    const chunks = [];
    let current = '';
    const push = () => { if (current.trim()) { chunks.push(current.trim()); current = ''; } };
    for (const para of paragraphs) {
        if (para.length > maxLen) {
            // 超长段落按句子切
            push();
            const sentences = para.split(/(?<=[。！？!?；;])/);
            let buf = '';
            for (const s of sentences) {
                if ((buf + s).length > maxLen && buf) { chunks.push(buf.trim()); buf = ''; }
                buf += s;
            }
            if (buf.trim()) chunks.push(buf.trim());
        } else if ((current + '\n' + para).length > maxLen) {
            push();
            current = para;
        } else {
            current = current ? current + '\n' + para : para;
        }
    }
    push();
    return chunks;
}

/**
 * 合成一段文本为 mp3 文件。
 * @returns 音频文件绝对路径
 */
async function synthesizeToFile(text, options = {}) {
    const voice = options.voice || 'zh-CN-XiaoxiaoNeural';
    const rate = options.rate || 0;          // 百分比，如 10
    const pitch = options.pitch || 0;        // Hz，如 5
    const outFile = options.outFile || path.join(os.tmpdir(), `novel-tts-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.mp3`);

    const tts = new MsEdgeTTS();
    await tts.setMetadata(voice, MP3_FORMAT);

    const prosody = {};
    if (rate) prosody.rate = `${rate > 0 ? '+' : ''}${rate}%`;
    if (pitch) prosody.pitch = `${pitch > 0 ? '+' : ''}${pitch}Hz`;

    const { audioStream } = tts.toStream(String(text || ''), prosody);
    const chunks = [];
    await new Promise((resolve, reject) => {
        audioStream.on('data', chunk => chunks.push(Buffer.from(chunk)));
        audioStream.on('end', resolve);
        audioStream.on('close', resolve);
        audioStream.on('error', reject);
    });
    if (!chunks.length) throw new Error('TTS 未生成音频数据。');
    fs.writeFileSync(outFile, Buffer.concat(chunks));
    return outFile;
}

/**
 * 合成长文本为多个 mp3 文件（按段）。
 * 单段失败时自动缩小该段文本重试一次。
 * @returns 音频文件路径数组
 */
async function synthesizeLong(text, options = {}) {
    const chunks = splitForTts(text, options.maxLen || 2500);
    if (!chunks.length) throw new Error('没有可朗读的文本。');
    const files = [];
    for (let i = 0; i < chunks.length; i++) {
        const outFile = path.join(os.tmpdir(), `novel-tts-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}.mp3`);
        try {
            files.push(await synthesizeToFile(chunks[i], { ...options, outFile }));
        } catch (error) {
            // 缩小重试：取该段前半
            const half = chunks[i].slice(0, Math.floor(chunks[i].length / 2)).trim();
            if (half.length > 50) {
                const retryFile = path.join(os.tmpdir(), `novel-tts-${Date.now()}-${i}-r-${Math.random().toString(36).slice(2, 6)}.mp3`);
                try {
                    files.push(await synthesizeToFile(half, { ...options, outFile: retryFile }));
                    continue;
                } catch (_) { /* 重试失败则跳过该段 */ }
            }
            console.warn(`[TTS] 第 ${i + 1} 段合成失败已跳过:`, error.message);
        }
    }
    if (!files.length) throw new Error('所有语音段生成失败，请检查网络后重试。');
    return files;
}

module.exports = { VOICES, splitForTts, synthesizeToFile, synthesizeLong };
