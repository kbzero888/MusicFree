/**
 * 歌词解析：文本 → 结构化歌词行 + 元信息，以及按播放位置定位当前行
 * 纯计算、无内部状态；当前行的加速提示由调用方持有并回传（见 findActiveLine 的 hintIndex）
 */
import type {
    ActiveLine,
    CompanionRole,
    LyricMeta,
    ParseLyricOptions,
    ParseLyricResult,
} from './types';
import type { LyricLine, LyricSegment, ParsedLyric } from '@/types';

/** 时间标签 [mm:ss.xx] / [hh:mm:ss.xx]（限 2~3 段，用于给单个标签分类） */
const TIME_TAG = /^\[\d+:\d+(?::\d+)?(?:\.\d+)?\]$/;
/** 行分隔：兼容 CRLF / LF / CR */
const LINE_BREAK = /\r\n?|\n/;

/** decodeLyric 的内部结果，额外带 timed 标记供翻译合并选择策略 */
interface DecodedLyric {
    lines: LyricLine[];
    /**
     * 与 lines 一一对应的**逻辑行号**：一行多时间戳展开出的多条播放行共享同一个号，
     * 只有时间戳、正文为空的行记 -1（不占号）。按行号合并译文时用它，而不是数组下标——
     * 下标是展开并按时间排序之后的播放序，跟原文的第几行早就不是一回事了
     */
    ordinals: number[];
    meta: LyricMeta;
    timed: boolean;
    /** 原文里的非空正文行数（不含展开）；供「行数是否一致」这类面向用户的计数 */
    sourceLines: number;
}

/** 一行按时间标签拆出的文本；行内逐字写法还会带片段与收尾时刻 */
interface SplitGroup {
    times: number[];
    text: string;
    segments?: LyricSegment[];
    end?: number;
}
/** 一行正文里由逐字标签切出的文本与时间 */
interface WordTiming {
    text: string;
    segments?: LyricSegment[];
    end?: number;
}
/**
 * 解析歌词文本
 * - 支持一行多时间戳、按时间升序排序并重排下标
 * - 支持行内逐字 LRC 与 ELRC 的未加密词级时间，转成 LyricLine.textSegments
 * - 标签间允许空白，正文可另起一行；正文后的时间戳开启下一句
 * - 无任何时间戳时降级为纯文本（每行 time 为 0）
 * - 纯元信息（无正文）不产生歌词行
 * - 正文无歌词行、但有翻译时，用翻译当正文
 * - 音译与翻译走同一套合并规则，配到实际当正文的那一轨上（翻译顶替正文时就是翻译轨）；音译自己不顶替正文
 */
export function parseLyric(
    raw: string,
    opts?: ParseLyricOptions,
): ParseLyricResult {
    const main = (raw ?? '').trim();
    const translation = opts?.translation?.trim();
    const romanization = opts?.romanization?.trim();

    const decoded = decodeLyric(main);

    // 先定下实际当正文的那一轨，音译再往它上面合
    let body = decoded;
    let meta = decoded.meta;
    if (decoded.lines.length === 0 && translation) {
        body = decodeLyric(translation);
        meta = { ...body.meta, ...decoded.meta };
    } else if (translation) {
        mergeCompanionText(decoded, decodeLyric(translation), 'translation');
    }
    if (romanization) {
        mergeCompanionText(body, decodeLyric(romanization), 'romanization');
    }

    return {
        lines: body.lines,
        meta,
        timed: body.timed,
        sourceLines: body.sourceLines,
    };
}

/**
 * 定位 timeSec 时刻应高亮的歌词行：起点不晚于 timeSec 的**非背景**行里起点最晚的一行
 * 背景行（和声、叠句）不当当前行；行的结束时刻不参与判定——一行唱完、下一行还没开始时它仍是当前行，
 * 行与行重叠时各自唱到哪由界面按每行自己的 time / end 算
 * 歌词随播放线性推进，故优先探测调用方回传的 hintIndex 及其下一行（O(1)），未命中再二分
 * @param hintIndex 上一次的当前行下标；传 -1 或越界都会安全退回二分
 */
export function findActiveLine(
    lines: ParsedLyric,
    timeSec: number,
    hintIndex?: number,
): ActiveLine {
    const len = lines.length;
    const first = lines[0];
    if (
        first === undefined ||
        !Number.isFinite(timeSec) ||
        timeSec < first.time
    ) {
        return { index: -1, line: null };
    }

    if (hintIndex !== undefined && hintIndex >= 0 && hintIndex < len) {
        if (isActiveAt(lines, hintIndex, timeSec)) {
            return { index: hintIndex, line: lines[hintIndex] ?? null };
        }
        const next = hintIndex + 1;
        if (next < len && isActiveAt(lines, next, timeSec)) {
            return { index: next, line: lines[next] ?? null };
        }
    }

    // 二分：最后一个 time <= timeSec 的行；落在背景行上就往前退到最近的非背景行
    let lo = 0;
    let hi = len - 1;
    let ans = 0;
    while (lo <= hi) {
        const mid = Math.floor((lo + hi) / 2);
        const line = lines[mid];
        if (line !== undefined && line.time <= timeSec) {
            ans = mid;
            lo = mid + 1;
        } else {
            hi = mid - 1;
        }
    }
    while (lines[ans]?.isBackground) {
        ans -= 1;
    }
    return { index: ans, line: lines[ans] ?? null };
}

/** 第 index 行之后的第一条非背景行；没有返回 null */
export function findNextMainLine(
    lines: ParsedLyric,
    index: number,
): LyricLine | null {
    for (let i = index + 1; i < lines.length; i += 1) {
        const line = lines[i];
        if (line !== undefined && !line.isBackground) {
            return line;
        }
    }
    return null;
}

/** 第 i 行在 timeSec 是否为当前行：非背景行，且 time[i] <= timeSec < 下一条非背景行的 time（末行无上界） */
function isActiveAt(lines: ParsedLyric, i: number, timeSec: number): boolean {
    const line = lines[i];
    if (line === undefined || line.isBackground || line.time > timeSec) {
        return false;
    }
    const nextLine = findNextMainLine(lines, i);
    return nextLine === null || timeSec < nextLine.time;
}

/** 解析单条歌词文本（不含翻译合并）：分出带时间戳的行 / 纯文本行 / 头部元信息 */
export function decodeLyric(raw: string): DecodedLyric {
    const meta: LyricMeta = {};
    const timedLines: { line: LyricLine; ordinal: number }[] = [];
    const plainTexts: string[] = [];
    // 逻辑行号：只有非空正文才占号，展开出的多条播放行共用一个
    let ordinal = 0;
    let pendingTimes: number[] = [];
    let pendingTexts: string[] = [];
    let pendingTiming: { segments?: LyricSegment[]; end?: number } | null = null;
    // 行级 LRC 正文里夹时间戳与行内逐字写法同形；整首看一次，避免逐行误判
    const inlineWordLrc = detectInlineWordLrc(raw);

    // 遇到下一组时间戳或文件结束才提交，承接另起一行的正文。
    const flushTimed = () => {
        if (pendingTimes.length === 0) {
            return;
        }
        const text = pendingTexts.join('\n');
        const segments =
            pendingTiming?.segments &&
            pendingTiming.segments.map(segment => segment.text).join('') ===
                text
                ? pendingTiming.segments
                : undefined;
        const end = pendingTiming?.end;
        const current = text.length > 0 ? ordinal++ : -1;
        for (const time of pendingTimes) {
            const line: LyricLine = { time, text };
            const shift = time - pendingTimes[0]!;
            if (segments?.length) {
                line.textSegments = segments.map(segment => {
                    const shifted: LyricSegment = {
                        time: segment.time + shift,
                        text: segment.text,
                    };
                    if (segment.end !== undefined) {
                        shifted.end = segment.end + shift;
                    }
                    return shifted;
                });
            }
            if (end !== undefined) {
                line.end = end + shift;
            }
            timedLines.push({ line, ordinal: current });
        }
        pendingTimes = [];
        pendingTexts = [];
        pendingTiming = null;
    };

    for (const rawLine of raw.split(LINE_BREAK)) {
        const line = rawLine.trim();
        const groups = inlineWordLrc
            ? splitInlineWordLine(line, meta, pendingTimes.length > 0)
            : splitLyricLine(line, meta, pendingTimes.length > 0);
        for (const group of groups) {
            const { times, text } = group;
            if (times.length > 0) {
                // 不把下一行的时间戳合到前一组，保留仅含时间戳的空白行。
                flushTimed();
                pendingTimes = times;
                pendingTexts = text.length > 0 ? [text] : [];
                pendingTiming =
                    group.segments !== undefined || group.end !== undefined
                        ? { segments: group.segments, end: group.end }
                        : null;
            } else if (pendingTimes.length > 0) {
                pendingTexts.push(text);
                // 正文另起一行后，原来的逐字片段已经覆盖不了整句
                pendingTiming = null;
            } else {
                plainTexts.push(text);
                ordinal += 1;
            }
        }
    }
    flushTimed();

    if (timedLines.length > 0) {
        // 排序只改播放顺序，不动逻辑行号
        timedLines.sort((a, b) => a.line.time - b.line.time);
        timedLines.forEach((entry, index) => {
            entry.line.index = index;
        });
        return {
            lines: timedLines.map(entry => entry.line),
            ordinals: timedLines.map(entry => entry.ordinal),
            meta,
            timed: true,
            sourceLines: ordinal,
        };
    }
    if (plainTexts.length > 0) {
        return {
            lines: plainTexts.map((text, index) => ({ time: 0, text, index })),
            ordinals: plainTexts.map((_text, index) => index),
            meta,
            timed: false,
            sourceLines: ordinal,
        };
    }
    return { lines: [], ordinals: [], meta, timed: false, sourceLines: 0 };
}

/**
 * 是否按行内逐字 LRC 解析整份文本。
 *
 * `[00:01]A [00:05]B` 这类一行多时间戳的旧写法，与 `[00:01]A[00:01.2]B` 的逐字写法同形，
 * 不能只看有没有多个标签。整首里至少有一行明显是逐字（四个文字块，或三个且相邻不超过 2 秒）才认定。
 * 这样单看一条 `[00:01]A [00:05]B [00:10]C` 仍走原来的行级解析。
 */
function detectInlineWordLrc(raw: string): boolean {
    for (const rawLine of raw.split(LINE_BREAK)) {
        const groups = splitLyricLine(rawLine.trim(), {}, false);
        // 一段正文前不论连着几个时间标签都只算一个文字块；取紧挨正文的时刻判断先后
        const timed = groups
            .filter(group => group.times.length > 0 && group.text.length > 0)
            .map(group => group.times[group.times.length - 1]!);
        if (timed.length < 3) {
            continue;
        }
        if (timed.some((time, i) => i > 0 && time < timed[i - 1]!)) {
            continue;
        }
        if (timed.length >= 4) {
            return true;
        }
        if (
            timed[1]! - timed[0]! <= 2 &&
            timed[2]! - timed[1]! <= 2
        ) {
            return true;
        }
    }
    return false;
}

/**
 * 按时间标签拆分一行：连续标签共用正文，正文后的时间标签另起一组。
 * 元标签只在行首读取；普通方括号和非法时间标签保留为正文。
 * continuation 表示承接上一行时间戳，此时正文可以先于本行的时间标签。
 */
function splitLyricLine(
    line: string,
    meta: LyricMeta,
    continuation: boolean,
): SplitGroup[] {
    const groups: SplitGroup[] = [];
    let times: number[] = [];
    let textStart = 0;
    let scan = 0;
    let leading = true;

    while (scan < line.length) {
        const begin = line.indexOf('[', scan);
        if (begin < 0) {
            break;
        }
        const end = line.indexOf(']', begin);
        if (end < 0) {
            break;
        }
        const tag = line.slice(begin, end + 1);
        const time = parseTimeTag(tag);
        if (time !== null) {
            const text = line.slice(textStart, begin).trim();
            if (text.length > 0) {
                // 尚无时间轴时不截掉普通或非法前缀，整段仍按纯文本处理。
                if (times.length === 0 && !continuation) {
                    break;
                }
                groups.push(withAngleWordTags({ times, text }));
                times = [];
                leading = false;
            }
            times.push(time);
            textStart = end + 1;
        } else if (
            leading &&
            line.slice(textStart, begin).trim() === '' &&
            parseMetaTag(meta, tag)
        ) {
            textStart = end + 1;
        } else {
            leading = false;
        }
        scan = end + 1;
    }

    let text = line.slice(textStart).trim();
    if (times.length > 0 || text.length > 0) {
        groups.push(withAngleWordTags({ times, text }));
    }
    return groups;
}

/** 正文里的合法 <mm:ss.xx> 词级标签转成逐字片段；没有标签时原样返回 */
function withAngleWordTags(group: SplitGroup): SplitGroup {
    const start = group.times[0];
    if (start === undefined) {
        return group;
    }
    const timing = parseTaggedWords(group.text, start, '<', '>');
    if (!timing) {
        return group;
    }
    return {
        times: group.times,
        text: timing.text,
        segments: timing.segments,
        end: timing.end,
    };
}

/**
 * 行内逐字 LRC：整份文本已判定为逐字格式时，一行只拆成一句，方括号时间标签都当词级标签。
 * 没有行首时间标签（承接上一行的正文）仍走原来的行级拆分。
 */
function splitInlineWordLine(
    line: string,
    meta: LyricMeta,
    continuation: boolean,
): SplitGroup[] {
    const times: number[] = [];
    let pos = 0;
    while (pos < line.length) {
        let scan = pos;
        while (scan < line.length && /\s/.test(line[scan]!)) {
            scan += 1;
        }
        if (line[scan] !== '[') {
            break;
        }
        const end = line.indexOf(']', scan + 1);
        if (end < 0) {
            break;
        }
        const tag = line.slice(scan, end + 1);
        const time = parseTimeTag(tag);
        if (time !== null) {
            times.push(time);
            pos = end + 1;
            continue;
        }
        if (parseMetaTag(meta, tag)) {
            pos = end + 1;
            continue;
        }
        break;
    }
    if (times.length === 0) {
        return splitLyricLine(line, meta, continuation);
    }
    const body = line.slice(pos).trim();
    if (body.length === 0) {
        return [{ times, text: '' }];
    }
    const timing = parseTaggedWords(body, times[0]!, '[', ']');
    if (!timing) {
        return [withAngleWordTags({ times, text: body })];
    }
    return [
        {
            times,
            text: timing.text,
            segments: timing.segments,
            end: timing.end,
        },
    ];
}

/**
 * 从正文里取出一串词级时间标签，保留标签之间的空白，并去掉整行首尾空白。
 * 末尾没有正文的时间标签作为收尾时刻；时间倒序等无效片段只保留纯文字，不产生逐字时间。
 */
function parseTaggedWords(
    body: string,
    start: number,
    open: '<' | '[',
    close: '>' | ']',
): WordTiming | null {
    const tokens: { time: number; text: string }[] = [];
    let current = start;
    let textStart = 0;
    let scan = 0;
    let found = false;
    while (scan < body.length) {
        const begin = body.indexOf(open, scan);
        if (begin < 0) {
            break;
        }
        const end = body.indexOf(close, begin + 1);
        if (end < 0) {
            break;
        }
        const tag = body.slice(begin, end + 1);
        const time = parseTimeTag(`[${tag.slice(1, -1)}]`);
        if (time === null) {
            scan = begin + 1;
            continue;
        }
        found = true;
        tokens.push({ time: current, text: body.slice(textStart, begin) });
        current = time;
        textStart = end + 1;
        scan = textStart;
    }
    if (!found) {
        return null;
    }
    tokens.push({ time: current, text: body.slice(textStart) });

    const segments: LyricSegment[] = [];
    let separator = false;
    for (const token of tokens) {
        const text = token.text.trim();
        if (text.length === 0) {
            // 标签之间只有空白：留到下一个文字块前补一个空格，不单独成一个片段
            if (token.text.length > 0) {
                separator = true;
            }
            continue;
        }
        const leading = /^\s/.test(token.text);
        const nextToPrevious = segments[segments.length - 1];
        if (nextToPrevious && (separator || leading)) {
            nextToPrevious.text += ' ';
        }
        segments.push({ time: token.time, text });
        separator = /\s$/.test(token.text);
    }
    if (segments.length === 0) {
        return { text: '' };
    }
    const text = segments.map(segment => segment.text).join('');
    let previous = start;
    for (const segment of segments) {
        if (segment.time < start || segment.time < previous) {
            return { text };
        }
        previous = segment.time;
    }
    const tail = tokens[tokens.length - 1];
    const lastSegment = segments[segments.length - 1];
    const end =
        tail &&
        segments.length > 0 &&
        lastSegment &&
        tail.text.trim() === '' &&
        tail.time >= previous &&
        tail.time > lastSegment.time
            ? tail.time
            : undefined;
    return { text, segments, end };
}

/** [mm:ss.xx] / [hh:mm:ss.xx] → 秒；非合法时间标签返回 null */
function parseTimeTag(tag: string): number | null {
    if (!TIME_TAG.test(tag)) {
        return null;
    }
    // 去掉首尾方括号后按冒号分段，逐段按 60 进位（分、时）
    let seconds = 0;
    for (const part of tag.slice(1, -1).split(':')) {
        seconds = seconds * 60 + Number(part);
    }
    return Number.isFinite(seconds) ? seconds : null;
}

/** 解析单个 [key:value] 元标签写入 meta，成功返回 true；offset 毫秒→秒、空值/非有限忽略 */
function parseMetaTag(meta: LyricMeta, tag: string): boolean {
    const inner = tag.slice(1, -1);
    const colon = inner.indexOf(':');
    if (colon < 0) {
        return false;
    }
    const key = inner.slice(0, colon).trim();
    // key 必须以字母开头，排除 [00:xx] 这类畸形时间标签冒充元信息
    if (!/^[a-zA-Z]/.test(key)) {
        return false;
    }
    const value = inner.slice(colon + 1).trim();
    if (key === 'offset') {
        const ms = Number(value);
        if (value !== '' && Number.isFinite(ms)) {
            meta.offset = ms / 1000;
        }
        return true;
    }
    meta[key] = value;
    return true;
}

/**
 * 把翻译 / 音译行合并进主歌词行（role 决定写进哪个字段，规则相同）
 *
 * 两轨都有时间轴 → 按时间戳精确匹配，行数对不上也不会串位；
 * 只要有一轨没有时间轴 → 按**逻辑行号**逐行配（网上抄来的译文多半只是纯文本行，
 * 不给它一条路等于译文根本用不了）。行号取自原文的非空正文序号，所以
 * 一行多时间戳展开出的多条播放行会拿到同一句译文，只有时间戳没正文的行也不会吃掉一句。
 * 一方多出来的行没有对应译文——是否会错位由上游（编辑器状态条）提醒，这里不做判断
 */
function mergeCompanionText(
    main: DecodedLyric,
    translation: DecodedLyric,
    role: CompanionRole,
): void {
    if (main.timed && translation.timed) {
        const byTime = new Map<number, string>();
        for (const line of translation.lines) {
            byTime.set(line.time, line.text);
        }
        for (const line of main.lines) {
            const translated = byTime.get(line.time);
            if (translated !== undefined) {
                line[role] = translated;
            }
        }
        return;
    }
    const byOrdinal = new Map<number, string>();
    translation.ordinals.forEach((ordinal, index) => {
        const text = translation.lines[index]?.text;
        if (ordinal >= 0 && text) {
            byOrdinal.set(ordinal, text);
        }
    });
    main.ordinals.forEach((ordinal, index) => {
        const translated = ordinal >= 0 ? byOrdinal.get(ordinal) : undefined;
        const line = main.lines[index];
        if (line && translated) {
            line[role] = translated;
        }
    });
}
