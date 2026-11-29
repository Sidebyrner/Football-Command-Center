/**
 * Which component draws each screen — the web's `RootView.view(for:)`. A
 * screen not built yet shows its placeholder; every league screen asks for
 * setup first.
 */
import { useEffect, type ComponentType } from 'react'
import { track } from '@ui/app/analytics'
import { isConfigured } from '@models/settings/AppSettings'
import type { Screen } from '@models/navigation/screens'
import { useApp, useModel } from '@ui/app/AppContext'
import { NeedsSetup } from '@ui/components/State'
import { Placeholder } from './Placeholder'
import { SettingsScreen } from './settings/SettingsScreen'
import { DraftPlanScreen, DraftScreen, OddsScreen, PowerRankingsScreen, ResearchScreen } from './tools'
import { DSTStreamScreen, IDPStreamScreen, KStreamScreen, QBStreamScreen, RBStreamScreen, TEStreamScreen, WRStreamScreen } from './streams'
import { DiscoverScreen } from './market/DiscoverScreen'
import { PlanningScreen } from './market/PlanningScreen'
import { TradesScreen } from './market/TradesScreen'
import { WaiversScreen } from './market/WaiversScreen'
import { BoardScreen } from './board/BoardScreen'
import { MyTeamScreen } from './team/MyTeamScreen'
import { InjuriesScreen } from './lineup/InjuriesScreen'
import { MatchupScreen } from './lineup/MatchupScreen'
import { SitStartScreen } from './lineup/SitStartScreen'
import { DecideScreen } from './lineup/DecideScreen'

/** Screens built so far; the rest render their placeholder. */
export const screens: Partial<Record<Screen, ComponentType>> = {
  settings: SettingsScreen,
  draft: DraftScreen,
  draftPlan: DraftPlanScreen,
  research: ResearchScreen,
  powerRankings: PowerRankingsScreen,
  odds: OddsScreen,
  qbStream: QBStreamScreen,
  rbStream: RBStreamScreen,
  wrStream: WRStreamScreen,
  teStream: TEStreamScreen,
  kStream: KStreamScreen,
  dstStream: DSTStreamScreen,
  idpStream: IDPStreamScreen,
  discovery: DiscoverScreen,
  waivers: WaiversScreen,
  trades: TradesScreen,
  planning: PlanningScreen,
  board: BoardScreen,
  dashboard: MyTeamScreen,
  sitStart: SitStartScreen,
  decide: DecideScreen,
  matchup: MatchupScreen,
  injuries: InjuriesScreen,
}

export function ScreenView({ screen }: { screen: Screen }) {
  const { services } = useApp()
  // Counted only when the build names an analytics endpoint (ui/app/analytics).
  useEffect(() => { track(screen.endsWith('Stream') ? 'stream_view' : 'pageview', { screen }) }, [screen])
  const settings = useModel(services.settingsModel).settings
  if (screen !== 'settings' && !isConfigured(settings)) return <NeedsSetup />
  const Component = screens[screen]
  return Component ? <Component /> : <Placeholder screen={screen} />
}
