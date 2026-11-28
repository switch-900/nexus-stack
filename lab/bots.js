// Bots for the simulated mesh: members that wander a square and send their
// position in the same wire format joinRoom() uses ({ k: 's', s: state }).

/**
 *   const crowd = addBots(sim, room.roomId, 999, { hz: 12 })
 *   crowd.stop()
 * Pass hz: 0 to drive them yourself with crowd.tick(dt).
 */
export function addBots(sim, roomId, n, { hz = 12, area = 80, speed = 3, moving = 1 } = {}) {
  const bots = []
  for (let i = 0; i < n; i++) {
    const bot = sim.addBot(roomId, 'bot-' + i)
    bot.x = (Math.random() - 0.5) * area
    bot.z = (Math.random() - 0.5) * area
    bot.heading = Math.random() * Math.PI * 2
    bot.moves = i < n * moving // the rest stand still and send nothing, as an idle player would not
    bot.sent = false
    bots.push(bot)
  }
  const half = area / 2
  const tick = (dt) => {
    for (const bot of bots) {
      if (bot.moves) {
        bot.heading += (Math.random() - 0.5) * 0.6
        bot.x = Math.max(-half, Math.min(half, bot.x + Math.cos(bot.heading) * speed * dt))
        bot.z = Math.max(-half, Math.min(half, bot.z + Math.sin(bot.heading) * speed * dt))
      } else if (bot.sent) continue
      bot.sent = true
      bot.broadcast({ k: 's', s: { x: bot.x, y: 0, z: bot.z } }, { reliable: false })
    }
  }
  const timer = hz ? setInterval(() => tick(1 / hz), 1000 / hz) : null
  return {
    bots,
    tick,
    stop() {
      clearInterval(timer)
      for (const bot of bots) bot.leave()
    },
  }
}
