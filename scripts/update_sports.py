#!/usr/bin/env python3
"""Refresh public SEC basketball/baseball fixtures without discarding verified data.

The upstream ESPN scoreboard is an optional source. A *read-only*, publicly
accessible Supabase schedule is the fallback for officially imported fixtures.
Never manufacture baseball first-pitch times from weekend-only series pairings.
"""
from __future__ import annotations

import datetime as dt
import json
import re
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "sports-schedules.json"
CONFIG = ROOT / "config.js"
UTC = dt.timezone.utc
try:
    from zoneinfo import ZoneInfo
    CENTRAL = ZoneInfo('America/Chicago')
except Exception:  # pragma: no cover - tzdata missing; SEC games are all CST/CDT.
    CENTRAL = dt.timezone(dt.timedelta(hours=-6))
SEC_IDS = {'333', '8', '2', '57', '61', '96', '99', '344', '142',
           '201', '145', '2579', '2633', '251', '245', '238'}
SPORTS = {
    'basketball': 'basketball/mens-college-basketball',
    'baseball': 'baseball/college-baseball',
}


def season(today):
    return today.year + 1 if today.month >= 8 else today.year


def start(sport, year):
    return dt.datetime(year - 1 if sport == 'basketball' else year,
                       11 if sport == 'basketball' else 2, 1, tzinfo=UTC)


def events_from_feed(data):
    """ESPN school schedules use different wrappers than scoreboards."""
    if not isinstance(data, dict):
        return []
    sources = [data.get('events'), data.get('schedule')]
    for group in (data.get('team'), data.get('content')):
        if isinstance(group, dict):
            sources.extend((group.get('events'), group.get('schedule')))
    # Some ESPN responses contain an empty top-level events array while the
    # actual team fixtures are nested under schedule or content. Never treat
    # that empty placeholder as proof that the entire feed has no games.
    for source in sources:
        if isinstance(source, list) and source:
            return source
        if isinstance(source, dict):
            for key in ('events', 'items'):
                items = source.get(key)
                if isinstance(items, list) and items:
                    return items
    return []


def scoreboard_months(sport, year):
    """Use ESPN-supported YYYYMM requests over the full sports season."""
    if sport == 'basketball':
        return [f'{year - 1}{m:02d}' for m in (11, 12)] + [
            f'{year}{m:02d}' for m in (1, 2, 3, 4)]
    return [f'{year}{m:02d}' for m in (2, 3, 4, 5, 6)]


def parse(data, sport, year):
    begin = start(sport, year)
    rows = []
    for event in events_from_feed(data):
        try:
            competitors = event['competitions'][0]['competitors']
            away = next(i for i in competitors if i.get('homeAway') == 'away')
            home = next(i for i in competitors if i.get('homeAway') == 'home')
            a, h = str(away['team']['id']), str(home['team']['id'])
            if a not in SEC_IDS and h not in SEC_IDS:
                continue
            tip = dt.datetime.fromisoformat(event['date'].replace('Z', '+00:00')).astimezone(UTC)
            # Reject out-of-season events returned by ambiguous ESPN team URLs.
            season_end = (dt.datetime(year, 4, 15, tzinfo=UTC)
                          if sport == 'basketball' else dt.datetime(year, 7, 1, tzinfo=UTC))
            if not (begin <= tip < season_end):
                continue

            def pts(player):
                value = player.get('score')
                if isinstance(value, dict):
                    value = value.get('value')
                return int(float(value)) if value not in (None, '') else None

            ap, hp = pts(away), pts(home)
            # Scoreboards put status on the event; team schedules only nest it
            # inside the competition. Read either so team-feed finals score.
            status = (event.get('status') or event['competitions'][0].get('status') or {}).get('type', {})
            final = bool(status.get('completed')) and ap is not None and hp is not None
            canceled = 'cancel' in status.get('name', '').lower()
            rows.append({
                'id': f'{sport}-{year}-{event["id"]}', 'sport': sport, 'season': year,
                'week': max(1, int((tip - begin).total_seconds() // 604800) + 1),
                'kickoff_at': tip.isoformat().replace('+00:00', 'Z'),
                'away_code': a, 'home_code': h,
                'away_name': away['team'].get('displayName', away['team'].get('name', 'Away')),
                'home_name': home['team'].get('displayName', home['team'].get('name', 'Home')),
                'away_score': ap, 'home_score': hp,
                'winner_code': h if final and hp > ap else a if final and ap > hp else None,
                'game_status': 'canceled' if canceled else 'final' if final else
                'live' if status.get('state') == 'in' else 'scheduled',
                'source': 'ESPN',
                # ESPN marks a TBD tipoff with timeValid=false; never present
                # its placeholder time as a real start.
                'provisional': event.get('timeValid') is False
            })
        except (KeyError, ValueError, StopIteration, TypeError, IndexError):
            continue
    return rows


def windows(sport, year, now):
    begin = start(sport, year)
    # Sweep the whole published season on every run. A rolling 112-day
    # horizon skips late fixtures and can permanently miss earlier additions.
    first = begin
    final = (dt.datetime(year, 4, 15, tzinfo=UTC) if sport == 'basketball'
             else dt.datetime(year, 7, 1, tzinfo=UTC))
    at = first
    while at < final:
        right = min(at + dt.timedelta(days=13), final)
        yield at, right
        at += dt.timedelta(days=14)


def download(url):
    with urlopen(Request(url, headers={
        'User-Agent': 'Mozilla/5.0 (compatible; SEC Pickem schedule)',
        'Accept': 'application/json'
    }), timeout=18) as response:
        return json.load(response)


def public_config():
    """These are intentionally published *browser* credentials, never admin keys."""
    text = CONFIG.read_text()
    endpoint = re.search(r"\burl:\s*['\"](https://[a-z0-9-]+\.supabase\.co)['\"]", text)
    key = re.search(r"\bpublishableKey:\s*['\"](sb_publishable_[A-Za-z0-9_-]+)['\"]", text)
    if not endpoint or not key:
        raise ValueError('Public SEC browser configuration is unavailable')
    return endpoint.group(1), key.group(1)


def load_public_games(sport, year):
    """Read-only REST endpoint with the exact same RLS as an anonymous browser."""
    endpoint, key = public_config()
    parameters = urlencode({
        'select': 'id,sport,season,week,kickoff_at,away_code,home_code,away_name,home_name,'
                  'away_score,home_score,winner_code,game_status,source,espn_event_id',
        'sport': f'eq.{sport}', 'season': f'eq.{year}',
        'order': 'kickoff_at.asc', 'limit': '1000'
    })
    url = endpoint + '/rest/v1/sec_sport_games?' + parameters
    request = Request(url, headers={
        'apikey': key, 'Accept': 'application/json',
        'User-Agent': 'SEC-Pickem-verified-public-schedule'
    })
    with urlopen(request, timeout=16) as response:
        rows = json.load(response)
    if not isinstance(rows, list):
        raise ValueError('Unexpected verified schedule response')
    return rows


def validated_public_games(rows, sport, year):
    """Reject untrusted/malformed rows and preserve the original imported IDs."""
    good = []
    for raw in rows:
        if not isinstance(raw, dict) or raw.get('sport') != sport or raw.get('season') != year:
            continue
        away, home = str(raw.get('away_code') or ''), str(raw.get('home_code') or '')
        if not away or not home or away == home or not (away in SEC_IDS or home in SEC_IDS):
            continue
        try:
            tip = dt.datetime.fromisoformat(str(raw['kickoff_at']).replace('Z', '+00:00'))
            if tip.tzinfo is None:
                continue
            tip = tip.astimezone(UTC)
            week = int(raw['week'])
            if week < 1 or week > 70 or tip.year < year - 1 or tip.year > year:
                continue
        except (KeyError, TypeError, ValueError):
            continue
        game_id = str(raw.get('id') or '')
        if not game_id.startswith(f'{sport}-{year}-') or len(game_id) > 150:
            continue
        status = raw.get('game_status')
        if status not in ('scheduled', 'live', 'final', 'canceled'):
            continue
        ap, hp = raw.get('away_score'), raw.get('home_score')
        winner = raw.get('winner_code') if status == 'final' else None
        if winner not in (away, home):
            winner = None
        good.append({
            'id': game_id, 'sport': sport, 'season': year, 'week': week,
            'kickoff_at': tip.isoformat().replace('+00:00', 'Z'),
            'away_code': away, 'home_code': home,
            'away_name': str(raw.get('away_name') or 'Away')[:150],
            'home_name': str(raw.get('home_name') or 'Home')[:150],
            'away_score': ap, 'home_score': hp, 'winner_code': winner,
            'game_status': status,
            'source': str(raw.get('source') or 'SEC verified import')[:100],
            'espn_event_id': raw.get('espn_event_id'),
        })
    return good


def game_day(kickoff_at):
    """Calendar day of a tip in Central time, where the league schedules games.

    A provisional 10 AM Central lock (16:00Z) and ESPN's actual 7:30 PM tip
    (01:30Z the NEXT UTC day) are the same game. Comparing UTC dates showed
    both as separate games, so always compare the Central day.
    """
    text = str(kickoff_at or '')
    try:
        tip = dt.datetime.fromisoformat(text.replace('Z', '+00:00'))
    except ValueError:
        return text[:10]
    if tip.tzinfo is None:
        return text[:10]
    return tip.astimezone(CENTRAL).date().isoformat()


def fixture_signature(game):
    """Match same-day opponents across ESPN and original server IDs."""
    def normalize(name):
        return re.sub(r'[^a-z0-9]', '', str(name or '').lower())
    return (game_day(game.get('kickoff_at')),
            normalize(game.get('away_name')), normalize(game.get('home_name')))


def merge_game(saved, game):
    """Keep authoritative game IDs, final results, and existing pick references."""
    old = saved.get(game['id'])
    if old:
        if old.get('game_status') == 'final' and game['game_status'] != 'final':
            game = {**game, 'game_status': 'final', 'winner_code': old.get('winner_code'),
                    'home_score': old.get('home_score'), 'away_score': old.get('away_score')}
        # Keep the initial lock when a fixture moves, and require an
        # explicit review of the proposed time to prevent accidental unlocks.
        # Repeated refreshes must not erase an unresolved conflict.
        if old.get('reschedule_pending'):
            game['reschedule_pending'] = old['reschedule_pending']
        if (old.get('kickoff_at') and game.get('kickoff_at')
                and old['kickoff_at'] != game['kickoff_at']
                and old.get('source') != 'ESPN'):
            game = {**game, 'kickoff_at': old['kickoff_at'],
                    'reschedule_pending': game['kickoff_at']}
    saved[game['id']] = game


def build(now=None, get=download, existing=None, fallback=None):
    now = now or dt.datetime.now(UTC)
    if fallback is None:
        # Existing tests and offline users who mock ESPN never touch production.
        fallback = load_public_games if get is download else lambda s, yr: []
    result = {'updated_at': now.isoformat().replace('+00:00', 'Z'), 'sports': {}}
    for sport, slug in SPORTS.items():
        year = season(now)
        old = ((existing or {}).get('sports') or {}).get(sport) or {}
        saved = {x['id']: x for x in old.get('games', []) if x.get('season') == year and x.get('id')}
        successes = 0
        # Month windows are supported by ESPN; YYYYMMDD-YYYYMMDD intervals
        # frequently return HTTP 400. Read conference and unfiltered feeds
        # so nonconference basketball matchups are not silently omitted.
        for month in scoreboard_months(sport, year):
            base = ('https://site.api.espn.com/apis/site/v2/sports/' + slug +
                    '/scoreboard?dates=' + month + '&limit=3000')
            urls = [base + '&groups=8', base] if sport == 'basketball' else [base + '&groups=8']
            for url in urls:
                try:
                    payload = get(url)
                    if not isinstance(payload, dict) or not isinstance(payload.get('events'), list):
                        raise ValueError('Unexpected ESPN scoreboard response')
                    for game in parse(payload, sport, year):
                        merge_game(saved, game)
                    successes += 1
                except Exception as ex:
                    print(sport, month, 'ESPN source unavailable:', type(ex).__name__)

        # Conference-filtered scoreboards omit many nonconference fixtures even
        # when requests succeed. Always sweep all sixteen SEC team schedules.
        # The two sources complement each other rather than acting as failover.
        team_coverage = {}
        if sport in ('basketball', 'baseball'):
            for team_id in sorted(SEC_IDS):
                team_url = ('https://site.api.espn.com/apis/site/v2/sports/'
                            + slug + '/teams/' + team_id
                            + '/schedule?season=' + str(year))
                # Without an explicit seasontype ESPN answers with the CURRENT
                # season phase (e.g. preseason in October) and returns zero
                # events. Ask for the regular season (2) and postseason (3).
                try:
                    team_games = parse(get(team_url + '&seasontype=2'), sport, year)
                except Exception as ex:
                    print(sport, 'team schedule unavailable:', team_id,
                          type(ex).__name__)
                    continue
                try:
                    team_games += parse(get(team_url + '&seasontype=3'), sport, year)
                except Exception:
                    pass  # Postseason is unpublished for most of the year.
                team_games = list({g['id']: g for g in team_games}.values())
                for game in team_games:
                    merge_game(saved, game)
                team_coverage[team_id] = len(team_games)

        official = []
        database_ok = False
        try:
            official = validated_public_games(fallback(sport, year), sport, year)
            database_ok = True
        except Exception as ex:
            print(sport, 'public verified schedule unavailable:', type(ex).__name__)

        # Official imports reuse the original IDs the pick server knows about.
        # For ESPN's different IDs, avoid double-displaying the SAME event.
        official_espn_ids = {str(g.get('espn_event_id'))
                             for g in official if g.get('espn_event_id')}
        official_signatures = {
            (g['away_code'], g['home_code'], game_day(g['kickoff_at']))
            for g in official
        }
        named_signatures = {fixture_signature(g) for g in official}
        for game in official:
            merge_game(saved, game)
        for game_id, game in list(saved.items()):
            if game.get('source') != 'ESPN' or game_id in {g['id'] for g in official}:
                continue
            espn_id = game_id.split('-')[-1]
            same_match = (
                (game['away_code'], game['home_code'], game_day(game['kickoff_at']))
                in official_signatures or fixture_signature(game) in named_signatures
            )
            if espn_id in official_espn_ids or same_match:
                del saved[game_id]

        # Different feeds can assign different IDs to one fixture. Keep the
        # official/server ID (which existing picks reference) whenever known;
        # never create two cards for the same scheduled matchup.
        unique = {}
        official_ids = {g['id'] for g in official}
        for game in saved.values():
            # Baseball doubleheaders can legitimately share opponents and day.
            # Match those by exact start time so neither game disappears.
            signature = (fixture_signature(game) if sport == 'basketball'
                         else (fixture_signature(game), game['kickoff_at']))
            prior = unique.get(signature)
            if prior is None:
                unique[signature] = game
            elif game['id'] in official_ids and prior['id'] not in official_ids:
                # Keep the server's original game ID, but retain a confirmed
                # result already obtained from another trusted source.
                if prior['game_status'] == 'final' and game['game_status'] != 'final':
                    game = {**game, 'game_status': 'final',
                            'home_score': prior['home_score'],
                            'away_score': prior['away_score'],
                            'winner_code': prior['winner_code']}
                unique[signature] = game
            elif prior['id'] not in official_ids and game['game_status'] == 'final' and prior['game_status'] != 'final':
                unique[signature] = game
            elif prior['id'] in official_ids and game['game_status'] == 'final' and prior['game_status'] != 'final':
                unique[signature] = {**prior, 'game_status': 'final',
                                     'home_score': game['home_score'],
                                     'away_score': game['away_score'],
                                     'winner_code': game['winner_code']}
        games = sorted(unique.values(), key=lambda g: (g['kickoff_at'], g['id']))
        sec_counts = {tid: sum(g.get('away_code') == tid or g.get('home_code') == tid for g in games)
                      for tid in SEC_IDS}
        # ESPN rejects multi-day basketball scoreboard ranges (HTTP 400), so the
        # per-school schedules are the working ESPN source for that sport.
        espn_ok = successes or any(team_coverage.values())
        issue = None
        if not games:
            issue = ('No verified individual first-pitch times yet; SEC baseball '
                     'weekend series previews remain available.' if sport == 'baseball' else
                     'No verified individual basketball matchups are available yet.')
        elif not espn_ok and not database_ok:
            issue = 'Live schedule sources unavailable; retaining previously confirmed games.'
        elif not espn_ok and database_ok:
            issue = 'Live ESPN feed unavailable; displaying verified SEC/university fixtures.'
        if sport == 'basketball' and now >= dt.datetime(year - 1, 10, 1, tzinfo=UTC):
            low = [tid for tid, count in sec_counts.items() if count < 25]
            if low:
                coverage_issue = ('Incomplete SEC basketball coverage: ' +
                                  ', '.join(f'{tid} ({sec_counts[tid]} games)' for tid in sorted(low)) +
                                  '. Check all 16 team feeds before trusting the calendar.')
                issue = (issue + ' ' if issue else '') + coverage_issue
        # Distinguish a successful HTTP response from actual fixture coverage.
        if sport == 'basketball' and not any(team_coverage.values()):
            issue = (issue + ' ' if issue else '') + 'All 16 school-level basketball feeds failed or returned no events.'
        # Diagnostic state describes verified coverage, never a promise that a
        # network request alone means the fixture list is complete.
        if sport == 'basketball' and len(team_coverage) < len(SEC_IDS):
            failed = len(SEC_IDS) - len(team_coverage)
            issue = (issue + ' ' if issue else '') + f'{failed} SEC school schedule requests failed.'
        result['sports'][sport] = {
            'season': year, 'games': games,
            'source': 'Verified SEC/university fixtures + ESPN',
            'source_windows': successes, 'verified_database_games': len(official),
            'database_connected': database_ok, 'team_coverage': team_coverage,
            'sec_team_game_counts': sec_counts, 'warning': issue
        }
        print(sport, year, len(games), 'games;', len(official),
              'verified database fixtures;', successes, 'ESPN windows')
    return result


def main():
    prior = json.loads(OUT.read_text()) if OUT.exists() else None
    data = build(existing=prior)
    OUT.write_text(json.dumps(data, indent=2, ensure_ascii=False) + '\n')


if __name__ == '__main__':
    main()
