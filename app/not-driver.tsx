import { Button, Gap, H1, Screen, Sub } from '@/components/crew/ui';
import { api } from '@/lib/runtime';

export default function NotDriver() {
  return (
    <Screen footer={<Button title="Sign out" variant="outline" onPress={() => void api.logout()} />}>
      <Gap h={60} />
      <H1>This app is for drivers</H1>
      <Sub>Owners and managers use the web console to watch the fleet and accept handovers.</Sub>
    </Screen>
  );
}
