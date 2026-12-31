/**
 * 歌词颜色面板：标准色一键选择、RGB 三通道提交、恢复默认只清掉覆盖项
 * ColorPicker / Input / Button 用字符串替身，只看面板自己的状态与配置写入
 */
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { showLyricColorPanel } from './LyricColorPanel';

const mockConfig: { highlightColor?: string } = {};
const mockSet = jest.fn();

jest.mock('@/components/overlay', () => ({
    definePanel: (view: unknown) => view,
}));
jest.mock('react-native-reanimated', () => {
    const { View } = jest.requireActual('react-native');
    return { __esModule: true, default: { View } };
});
jest.mock('@/components/ui/Button', () => ({ Button: 'Button' }));
jest.mock('@/components/ui/ColorPicker', () => ({
    ColorPicker: 'ColorPicker',
}));
jest.mock('@/components/ui/Input', () => ({ Input: 'Input' }));
jest.mock('@/components/ui/Text', () => ({ Text: 'Text' }));
jest.mock('@/core/config', () => ({
    config: {
        set: (key: string, value: unknown) => mockSet(key, value),
    },
    useConfig: (key: string) =>
        key === 'lyric.highlightColor' ? mockConfig.highlightColor : undefined,
}));
jest.mock('@/design', () => ({
    borderWidth: { hairline: 1 },
    layout: { controlHeight: { sm: 36 }, hitTarget: 44 },
    opacity: { pressed: 0.7 },
    radius: { full: 9999 },
    space: { xs: 4, sm: 8, md: 12, lg: 16 },
    useColors: () => ({
        border: '#cccccc',
        coverAccent: '#ff6f3c',
        text: '#111111',
    }),
}));
jest.mock('@/i18n', () => ({
    useT: () => (key: string) => key,
}));

const Panel = showLyricColorPanel as unknown as React.ComponentType;

function render(): ReactTestRenderer {
    let renderer!: ReactTestRenderer;
    act(() => {
        renderer = create(<Panel />);
    });
    return renderer;
}

function inputByLabel(renderer: ReactTestRenderer, label: string) {
    return renderer.root
        .findAllByType('Input' as never)
        .find(node => node.props.accessibilityLabel === label)!;
}

beforeEach(() => {
    mockConfig.highlightColor = undefined;
    mockSet.mockClear();
});

it('点标准色立即写入配置', () => {
    const renderer = render();
    const red = renderer.root
        .find(
            node =>
                node.props.accessibilityLabel === 'lyricColorPanel.preset.red' &&
                typeof node.props.onPress === 'function',
        );
    act(() => red?.props.onPress());
    expect(mockSet).toHaveBeenCalledWith('lyric.highlightColor', '#ff3b30');
    expect(
        renderer.root.findByType('ColorPicker' as never).props.value,
    ).toBe('#ff3b30');
});

it('RGB 三通道提交后转成 Hex 并写入配置', () => {
    const renderer = render();
    act(() =>
        inputByLabel(renderer, 'lyricColorPanel.a11y.red').props.onChangeText(
            '0',
        ),
    );
    act(() =>
        inputByLabel(renderer, 'lyricColorPanel.a11y.green').props.onChangeText(
            '0',
        ),
    );
    act(() =>
        inputByLabel(renderer, 'lyricColorPanel.a11y.blue').props.onChangeText(
            '255',
        ),
    );
    act(() =>
        inputByLabel(renderer, 'lyricColorPanel.a11y.blue').props.onBlur(),
    );
    expect(mockSet).toHaveBeenCalledWith('lyric.highlightColor', '#0000ff');
    expect(
        renderer.root.findByType('ColorPicker' as never).props.value,
    ).toBe('#0000ff');
});

it('非法 RGB 输入退回当前颜色，不写入配置', () => {
    const renderer = render();
    act(() =>
        inputByLabel(renderer, 'lyricColorPanel.a11y.red').props.onChangeText(
            '256',
        ),
    );
    act(() =>
        inputByLabel(renderer, 'lyricColorPanel.a11y.red').props.onBlur(),
    );
    expect(mockSet).not.toHaveBeenCalled();
    expect(
        inputByLabel(renderer, 'lyricColorPanel.a11y.red').props.value,
    ).toBe('255');
});

it('恢复默认清除自定义颜色，预览回到主题强调色', () => {
    mockConfig.highlightColor = '#0000ff';
    const renderer = render();
    const restore = renderer.root
        .findAllByType('Button' as never)
        .find(
            node => node.props.children === 'lyricColorPanel.restoreDefault',
        );
    act(() => restore?.props.onPress());
    expect(mockSet).toHaveBeenCalledWith('lyric.highlightColor', undefined);
    expect(
        renderer.root.findByType('ColorPicker' as never).props.value,
    ).toBe('#ff6f3c');
});
