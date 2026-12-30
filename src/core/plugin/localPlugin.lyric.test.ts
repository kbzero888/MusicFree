import { exists, readFile } from '@dr.pogodin/react-native-fs';

import { readTags } from '@/infra/audioTags';

import { localPlugin } from './localPlugin';

import type { MusicItem } from '@/types';

jest.mock('@dr.pogodin/react-native-fs', () => ({
    exists: jest.fn(),
    readFile: jest.fn(),
}));
jest.mock('@/infra/audioTags', () => ({
    readTags: jest.fn(),
    resolveCover: jest.fn(),
}));

const mockExists = jest.mocked(exists);
const mockReadFile = jest.mocked(readFile);
const mockReadTags = jest.mocked(readTags);

const item = {
    platform: '本地',
    id: '1',
    title: '歌',
    artist: '歌手',
    url: `file:///sdcard/Music/${encodeURIComponent('歌.mp3')}`,
} as MusicItem;

describe('本地插件读取逐字歌词', () => {
    beforeEach(() => {
        jest.resetAllMocks();
        mockReadTags.mockResolvedValue({
            fields: {},
            durationMs: 0,
            bitrateKbps: 0,
            sampleRateHz: 44100,
            channels: 2,
            hasCoverArt: false,
        });
    });

    it('同名 .lrc 仍优先于 .elrc', async () => {
        mockExists.mockImplementation(
            async path => path.endsWith('.lrc') || path.endsWith('.elrc'),
        );
        mockReadFile.mockImplementation(async path =>
            path.endsWith('.lrc')
                ? '[00:01.00]主[00:01.20]词'
                : '[00:02.00]<00:02.00>elrc',
        );

        await expect(localPlugin.methods.getLyric(item)).resolves.toEqual({
            rawLrc: '[00:01.00]主[00:01.20]词',
        });
    });

    it('没有 .lrc 时读取同名 .elrc；.lrc 是空文件时也继续试 .elrc', async () => {
        mockExists.mockImplementation(
            async path => path.endsWith('.lrc') || path.endsWith('.elrc'),
        );
        mockReadFile.mockImplementation(async path =>
            path.endsWith('.lrc')
                ? '  \n'
                : '[00:02.00]<00:02.00>逐<00:02.30>字',
        );

        await expect(localPlugin.methods.getLyric(item)).resolves.toEqual({
            rawLrc: '[00:02.00]<00:02.00>逐<00:02.30>字',
        });
    });
});
