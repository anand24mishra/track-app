import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, Text, TextInput } from 'react-native';
import { StatusBanner } from '../src/ui/StatusBanner.tsx';
import { styles } from '../src/ui/theme.ts';
import { useController, useTrack } from '../src/ui/TrackProvider.tsx';

export default function Settings() {
  const view = useTrack();
  const controller = useController();
  const router = useRouter();
  const [url, setUrl] = useState(view.baseUrl);
  const [invalid, setInvalid] = useState(false);

  const save = async () => {
    if (await controller.setBaseUrl(url)) router.back();
    else setInvalid(true);
  };

  return (
    <ScrollView style={styles.screen} keyboardShouldPersistTaps="handled">
      <StatusBanner />
      <TextInput
        style={styles.input}
        value={url}
        onChangeText={(value) => {
          setUrl(value);
          setInvalid(false);
        }}
        accessibilityLabel="Server address"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
      />
      <Text style={[styles.muted, styles.padded]}>
        {invalid
          ? 'That is not a server address.'
          : 'Android emulator: http://10.0.2.2:4010. Real phone: http://<computer LAN IP>:4010.'}
      </Text>
      <Pressable style={styles.button} accessibilityRole="button" accessibilityLabel="Save and sync" onPress={save}>
        <Text style={styles.buttonText}>Save and sync</Text>
      </Pressable>
      <Text style={[styles.muted, styles.padded]}>
        {view.txns.length} transactions saved on this phone. Changing the address keeps them on screen until the new
        server has been downloaded in full.
      </Text>
    </ScrollView>
  );
}
