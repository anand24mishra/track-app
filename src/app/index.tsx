import { FlashList } from '@shopify/flash-list';
import type { FlashListRef } from '@shopify/flash-list';
import { Stack, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, RefreshControl, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { buildList } from '../domain/sections.ts';
import type { ListItem } from '../domain/sections.ts';
import { MonthHeader, TxnRow } from '../ui/rows.tsx';
import { StatusBanner } from '../ui/StatusBanner.tsx';
import { colors, styles } from '../ui/theme.ts';
import { useController, useTrack } from '../ui/TrackProvider.tsx';

const SEARCH_DELAY_MS = 200;

export default function Track() {
  const view = useTrack();
  const controller = useController();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const list = useRef<FlashListRef<ListItem>>(null);
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [atTop, setAtTop] = useState(true);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(text), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [text]);

  const items = useMemo(() => buildList(view.txns, view.keys, query), [view.txns, view.keys, query]);
  const headers = useMemo(() => items.flatMap((item, i) => (item.type === 'month' ? [i] : [])), [items]);

  // New results start at the top; a sync that changes rows does not move the user.
  useEffect(() => {
    list.current?.scrollToOffset({ offset: 0, animated: false });
  }, [query]);

  const open = useCallback((id: string) => router.push({ pathname: '/txn/[id]', params: { id } }), [router]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await controller.sync('manual');
    } finally {
      setRefreshing(false);
    }
  }, [controller]);

  const renderItem = useCallback(
    ({ item }: { item: ListItem }) =>
      item.type === 'month' ? (
        <MonthHeader month={item.month} totals={item.totals} matches={item.matches} complete={view.complete} />
      ) : (
        <TxnRow txn={item.txn} onOpen={open} />
      ),
    [open, view.complete],
  );

  const syncing = view.sync.phase === 'syncing';

  return (
    <View style={styles.screen}>
      <Stack.Screen
        options={{
          headerRight: () => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Server settings"
              onPress={() => router.push('/settings')}>
              <Text style={styles.link}>Server</Text>
            </Pressable>
          ),
        }}
      />
      <StatusBanner />
      <View style={styles.searchRow}>
        <TextInput
          style={styles.search}
          value={text}
          onChangeText={setText}
          placeholder="Search by merchant"
          placeholderTextColor={colors.muted}
          accessibilityLabel="Search by merchant"
          autoCorrect={false}
          autoCapitalize="none"
          returnKeyType="search"
        />
        {text ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clear search"
            onPress={() => {
              setText('');
              setQuery('');
            }}>
            <Text style={styles.link}>Clear</Text>
          </Pressable>
        ) : null}
      </View>
      {items.length === 0 ? (
        <View style={styles.centered}>
          {!view.ready ? null : query ? (
            <>
              <Text style={styles.emptyTitle}>No merchant matches “{query}”</Text>
              {view.complete ? null : <Text style={styles.muted}>Only part of your history is downloaded.</Text>}
            </>
          ) : (
            <>
              <Text style={styles.emptyTitle}>
                {syncing
                  ? 'Downloading your transactions'
                  : view.complete
                    ? 'No transactions yet'
                    : 'No transactions saved on this phone'}
              </Text>
              {syncing || view.complete ? null : (
                <>
                  <Text style={styles.muted}>Server: {view.baseUrl}</Text>
                  <Pressable accessibilityRole="button" onPress={refresh}>
                    <Text style={styles.link}>Try again</Text>
                  </Pressable>
                </>
              )}
            </>
          )}
        </View>
      ) : (
        <FlashList
          ref={list}
          data={items}
          renderItem={renderItem}
          keyExtractor={(item) => item.key}
          getItemType={(item) => item.type}
          stickyHeaderIndices={headers}
          // Scrolled down, a sync must not move the user. At the top, new rows
          // must appear: holding position there hid a whole new month above.
          maintainVisibleContentPosition={{ disabled: atTop }}
          onScroll={(event) => setAtTop(event.nativeEvent.contentOffset.y < 8)}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={{ paddingBottom: insets.bottom }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
        />
      )}
    </View>
  );
}
