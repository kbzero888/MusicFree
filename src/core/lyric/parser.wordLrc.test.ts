import { parseLyric } from './parser';

describe('ELRC 增强逐字歌词', () => {
    it('尖括号词级时间转成片段，末尾无正文的时间标签作为结束时刻', () => {
        expect(
            parseLyric(
                '[00:01.00]<00:01.00>Hello <00:01.40>world<00:02.10>',
            ).lines,
        ).toStrictEqual([
            {
                time: 1,
                text: 'Hello world',
                end: 2.1,
                textSegments: [
                    { time: 1, text: 'Hello ' },
                    { time: 1.4, text: 'world' },
                ],
                index: 0,
            },
        ]);
    });

    it('词级标签两侧的空白只留一个，显示文字不出现双空格', () => {
        expect(
            parseLyric('[00:02]<00:02.00> Hello <00:02.50> world').lines[0],
        ).toStrictEqual({
            time: 2,
            text: 'Hello world',
            textSegments: [
                { time: 2, text: 'Hello ' },
                { time: 2.5, text: 'world' },
            ],
            index: 0,
        });
    });

    it('保留非时间尖括号，不把普通文本当作逐字标签', () => {
        const line = parseLyric('[00:01.00]A <hello> B').lines[0];
        expect(line?.text).toBe('A <hello> B');
        expect(line?.textSegments).toBeUndefined();
    });

    it('时间倒序的词级标签不产生逐字时间，但不再残留在正文里', () => {
        const line = parseLyric('[00:01.00]<00:02.00>A<00:01.50>B').lines[0];
        expect(line).toStrictEqual({ time: 1, text: 'AB', index: 0 });
    });

    it('一行多时间戳与 ELRC 并存时，逐字片段按重复出现的时间平移', () => {
        const lines = parseLyric(
            '[00:01.00][00:05.00]<00:01.00>Hello <00:01.50>world',
        ).lines;
        expect(lines.map(line => line.time)).toEqual([1, 5]);
        expect(lines[0]?.textSegments).toEqual([
            { time: 1, text: 'Hello ' },
            { time: 1.5, text: 'world' },
        ]);
        expect(lines[1]?.textSegments).toEqual([
            { time: 5, text: 'Hello ' },
            { time: 5.5, text: 'world' },
        ]);
    });
});

describe('行内逐字 LRC', () => {
    it('方括号词级时间转成片段，文件里较短的行也按逐字处理', () => {
        const lines = parseLyric(
            '[00:00.00]桃[00:00.04]花[00:00.23]诺\n[00:01.00]春[00:01.20]秋',
        ).lines;
        expect(lines).toStrictEqual([
            {
                time: 0,
                text: '桃花诺',
                textSegments: [
                    { time: 0, text: '桃' },
                    { time: 0.04, text: '花' },
                    { time: 0.23, text: '诺' },
                ],
                index: 0,
            },
            {
                time: 1,
                text: '春秋',
                textSegments: [
                    { time: 1, text: '春' },
                    { time: 1.2, text: '秋' },
                ],
                index: 1,
            },
        ]);
    });

    it('连续重复的词级时间标签只留下有文字的那些片段', () => {
        const line = parseLyric(
            '[00:00.00]乱[00:00.19][00:00.19]舞[00:00.39]春',
        ).lines[0];
        expect(line).toStrictEqual({
            time: 0,
            text: '乱舞春',
            textSegments: [
                { time: 0, text: '乱' },
                { time: 0.19, text: '舞' },
                { time: 0.39, text: '春' },
            ],
            index: 0,
        });
    });

    it('英文词之间的空白保留，标签两侧的空白不重复', () => {
        const line = parseLyric(
            '[00:01.00]Hello [00:01.40]world [00:01.90]again',
        ).lines[0];
        expect(line).toStrictEqual({
            time: 1,
            text: 'Hello world again',
            textSegments: [
                { time: 1, text: 'Hello ' },
                { time: 1.4, text: 'world ' },
                { time: 1.9, text: 'again' },
            ],
            index: 0,
        });
    });

    it('末尾没有正文的词级时间标签作为行结束时刻', () => {
        const line = parseLyric(
            '[00:01.00]A[00:01.20]B[00:01.40]C[00:02.00]',
        ).lines[0];
        expect(line?.end).toBe(2);
        expect(line?.textSegments).toEqual([
            { time: 1, text: 'A' },
            { time: 1.2, text: 'B' },
            { time: 1.4, text: 'C' },
        ]);
    });

    it('行级多时间戳旧写法不受影响', () => {
        expect(
            parseLyric('[00:01.00]A [00:05.00]B [00:10.00]C').lines,
        ).toStrictEqual([
            { time: 1, text: 'A', index: 0 },
            { time: 5, text: 'B', index: 1 },
            { time: 10, text: 'C', index: 2 },
        ]);
    });

    it('QRC / KRC 这类其他格式不误判，仍按纯文本处理', () => {
        const raw = '[0,1940]A(0,100)B\n[0,350,0]C';
        expect(parseLyric(raw).lines).toStrictEqual([
            { time: 0, text: '[0,1940]A(0,100)B', index: 0 },
            { time: 0, text: '[0,350,0]C', index: 1 },
        ]);
    });

    it('逐字正文仍按时间戳合并行级译文', () => {
        const line = parseLyric(
            '[00:01.00]桃[00:01.20]花[00:01.40]诺',
            { translation: '[00:01.00]桃花诺' },
        ).lines[0];
        expect(line?.translation).toBe('桃花诺');
        expect(line?.textSegments?.map(segment => segment.text).join('')).toBe(
            '桃花诺',
        );
    });
});
