/**
 * 歌词颜色面板：方形色域 + Hex / RGB 数值 + 标准色快捷选择，边选边写入全局配置
 * 只覆盖歌词高亮色；未设置时跟随主题强调色，恢复默认即清掉这项覆盖
 */
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { definePanel } from '@/components/overlay';
import { Button } from '@/components/ui/Button';
import { ColorPicker } from '@/components/ui/ColorPicker';
import { Input } from '@/components/ui/Input';
import { Text } from '@/components/ui/Text';
import { config, useConfig } from '@/core/config';
import {
    borderWidth,
    layout,
    opacity,
    radius,
    space,
    useColors,
} from '@/design';
import { useT } from '@/i18n';
import { colord } from '@/utils/color';

/** 标准色快捷项；色值是用户偏好数据，不是界面主题 token */
const STANDARD_COLORS = [
    { key: 'red', color: '#ff3b30' },
    { key: 'orange', color: '#ff9500' },
    { key: 'yellow', color: '#ffcc00' },
    { key: 'green', color: '#34c759' },
    { key: 'cyan', color: '#32ade6' },
    { key: 'blue', color: '#007aff' },
    { key: 'purple', color: '#af52de' },
    { key: 'pink', color: '#ff2d55' },
] as const;

const RGB_KEYS = ['red', 'green', 'blue'] as const;

/** 只保留 RGB，透明度统一按不透明处理（歌词文字不适合半透明） */
function opaqueHex(value: string): string {
    return colord(value).alpha(1).toHex();
}

function channelTexts(value: string): [string, string, string] {
    const { r, g, b } = colord(value).toRgb();
    return [String(r), String(g), String(b)];
}

function LyricColorPanelView() {
    const t = useT();
    const colors = useColors();
    const configured = useConfig('lyric.highlightColor');
    const fallback = colors.coverAccent;
    const value = configured ?? fallback;
    const [current, setCurrent] = useState(() => opaqueHex(value));
    const [channels, setChannels] = useState(() => channelTexts(value));

    useEffect(() => {
        setCurrent(opaqueHex(value));
        setChannels(channelTexts(value));
    }, [value]);

    const apply = (next: string) => {
        const normalized = opaqueHex(next);
        setCurrent(normalized);
        setChannels(channelTexts(normalized));
        config.set('lyric.highlightColor', normalized);
    };

    const restoreDefault = () => {
        config.set('lyric.highlightColor', undefined);
        setCurrent(opaqueHex(fallback));
        setChannels(channelTexts(fallback));
    };

    const updateChannel = (index: number, text: string) => {
        setChannels(previous => {
            const next: [string, string, string] = [...previous];
            next[index] = text;
            return next;
        });
    };

    const commitChannels = () => {
        const values = channels.map(text => text.trim());
        const numbers = values.map(Number);
        if (
            values.some(channel => !/^\d{1,3}$/.test(channel)) ||
            numbers.some(channel => !Number.isInteger(channel) || channel > 255)
        ) {
            setChannels(channelTexts(current));
            return;
        }
        const [r, g, b] = numbers as [number, number, number];
        apply(colord({ r, g, b }).toHex());
    };

    return (
        <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.root}
            bounces={false}
            keyboardShouldPersistTaps="handled"
        >
            <Text size="xl" weight="bold" lineHeight="tight">
                {t('lyricColorPanel.title')}
            </Text>

            <View style={styles.section}>
                <Text size="sm" color="textSecondary">
                    {t('lyricColorPanel.standardColors')}
                </Text>
                <View style={styles.presets}>
                    {STANDARD_COLORS.map(preset => {
                        const selected = current === preset.color;
                        return (
                            <Pressable
                                key={preset.key}
                                onPress={() => apply(preset.color)}
                                accessibilityRole="button"
                                accessibilityLabel={t(
                                    `lyricColorPanel.preset.${preset.key}`,
                                )}
                                accessibilityState={{ selected }}
                                style={({ pressed }) => [
                                    styles.presetHit,
                                    pressed && { opacity: opacity.pressed },
                                ]}
                            >
                                <View
                                    style={[
                                        styles.presetSwatch,
                                        {
                                            backgroundColor: preset.color,
                                            borderColor: selected
                                                ? colors.text
                                                : colors.border,
                                        },
                                    ]}
                                />
                            </Pressable>
                        );
                    })}
                </View>
            </View>

            <ColorPicker
                value={current}
                onChange={apply}
                showOpacity={false}
            />

            <View style={styles.section}>
                <Text size="sm" color="textSecondary">
                    {t('lyricColorPanel.rgb')}
                </Text>
                <View style={styles.rgbRow}>
                    {RGB_KEYS.map((key, index) => (
                        <View key={key} style={styles.channel}>
                            <Text size="sm" color="textSecondary">
                                {t(`lyricColorPanel.channels.${key}`)}
                            </Text>
                            <Input
                                value={channels[index] ?? ''}
                                onChangeText={text => updateChannel(index, text)}
                                onSubmitEditing={commitChannels}
                                onBlur={commitChannels}
                                keyboardType="number-pad"
                                maxLength={3}
                                selectTextOnFocus
                                size="md"
                                style={styles.channelInput}
                                accessibilityLabel={t(
                                    `lyricColorPanel.a11y.${key}`,
                                )}
                            />
                        </View>
                    ))}
                </View>
            </View>

            <Button
                variant="filled"
                tone="neutral"
                onPress={restoreDefault}
            >
                {t('lyricColorPanel.restoreDefault')}
            </Button>
        </ScrollView>
    );
}

/** 打开歌词颜色面板；改动立即应用，关闭不回滚 */
const showLyricColorPanel = definePanel<void, void>(LyricColorPanelView);

const styles = StyleSheet.create({
    scroll: {
        flexGrow: 0,
        flexShrink: 1,
    },
    root: {
        paddingHorizontal: space.lg,
        gap: space.lg,
    },
    section: {
        gap: space.sm,
    },
    presets: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: space.xs,
    },
    presetHit: {
        width: layout.hitTarget,
        height: layout.hitTarget,
        alignItems: 'center',
        justifyContent: 'center',
    },
    presetSwatch: {
        width: layout.controlHeight.sm,
        height: layout.controlHeight.sm,
        borderRadius: radius.full,
        borderWidth: borderWidth.hairline,
    },
    rgbRow: {
        flexDirection: 'row',
        gap: space.sm,
    },
    channel: {
        flex: 1,
        gap: space.xs,
    },
    channelInput: {
        flex: 1,
    },
});

export { showLyricColorPanel };
