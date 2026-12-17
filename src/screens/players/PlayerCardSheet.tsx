/**
 * The Player Card, as a sheet over whatever screen opened it — the port of
 * `PlayerCardSheet`. Closes with Escape, the close button or a tap outside.
 */
import { useEffect } from 'react'
import { useApp, useModel } from '@ui/app/AppContext'
import { Sheet } from '@ui/components/Sheet'
import type { PlayerCardModel } from '@models/player/PlayerCardModel'
import { PlayerCardView } from './PlayerCardView'

export function PlayerCardSheet() {
  const { playerCard, closePlayerCard } = useApp()
  if (!playerCard) return null
  return (
    <Sheet onClose={closePlayerCard} label="Player card">
      <LoadedCard model={playerCard} />
    </Sheet>
  )
}

function LoadedCard({ model }: { model: PlayerCardModel }) {
  const card = useModel(model)
  useEffect(() => { void card.load() }, [card])
  return <PlayerCardView model={card} />
}
