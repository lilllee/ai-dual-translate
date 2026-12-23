// 서버마다 한꺼번에 보내는 요청의 수를 지킨다. 페이지(프레임)는 저마다 자기 몫만 세므로, 탭을 여럿 켜면
// 합이 서버가 감당하는 수를 넘는다. 자리가 나면 지금 보고 있는 탭의 요청부터 보낸다.
// background(service worker)에서 쓴다. chrome API 를 쓰지 않으므로 node 테스트에서도 돈다.

export function createLimiter() {
  const lanes = new Map(); // 서버 주소 → { running: 보낸 수, waiting: [{ limit, owner, isFront, start, cancel }] }

  function next(key) {
    const lane = lanes.get(key);
    while (lane.waiting.length > 0) {
      const at = Math.max(0, lane.waiting.findIndex((job) => job.isFront())); // 보고 있는 탭이 없으면 먼저 온 것부터
      if (lane.running >= lane.waiting[at].limit) return;
      const [job] = lane.waiting.splice(at, 1);
      lane.running++;
      job.start();
    }
    if (lane.running === 0) lanes.delete(key);
  }

  return {
    // task 를 차례가 되면 부르고 그 결과를 돌려준다. owner: 누구의 요청인지 (drop 할 때 쓴다), isFront: 지금 먼저 보낼 것인지
    run(key, { limit, owner, isFront = () => false }, task) {
      return new Promise((resolve, reject) => {
        const start = () => {
          Promise.resolve()
            .then(task)
            .then(resolve, reject)
            .finally(() => {
              lanes.get(key).running--;
              next(key);
            });
        };
        const cancel = () => reject(Object.assign(new Error("cancelled"), { code: "CANCELLED" }));
        if (!lanes.has(key)) lanes.set(key, { running: 0, waiting: [] });
        lanes.get(key).waiting.push({ limit, owner, isFront, start, cancel });
        next(key);
      });
    },

    // 기다리던 요청을 버린다 (껐거나, 닫았거나, 서버 오류로 멈춘 탭). 이미 보낸 것은 그대로 둔다.
    drop(owner) {
      for (const lane of lanes.values()) {
        const dropped = lane.waiting.filter((job) => job.owner === owner);
        lane.waiting = lane.waiting.filter((job) => job.owner !== owner);
        for (const job of dropped) job.cancel();
      }
    },
  };
}
