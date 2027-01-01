import { RoomLobbyClient } from '@/src/components/RoomLobbyClient';

export default async function MultiplayerRoomPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  return <RoomLobbyClient roomCode={code} />;
}
