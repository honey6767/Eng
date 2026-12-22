import { seeded } from '@/services/drill/drill';

/**
 * 오늘의 주제 풀 (앱 안에 저장 — AI 요청 없음)
 * ko: 주제 / en·enKo: AI 친구의 첫 질문(앱 기본 대사)
 */
export interface Topic {
  id: string;
  ko: string;
  en: string;
  enKo: string;
}

const RAW: [string, string, string, string][] = [
  ['after-work', '퇴근 후 뭐 할지', 'Hey! Any plans for after work today?', '안녕! 오늘 퇴근하고 뭐 할 거야?'],
  ['diet-fail', '주말에 망한 다이어트', 'So… how did your diet go over the weekend?', '그래서… 주말에 다이어트는 어떻게 됐어?'],
  ['recent-buy', '최근에 산 물건', 'Did you buy anything fun recently?', '요즘 뭐 재밌는 거 샀어?'],
  ['weekend-plan', '이번 주말 계획', 'Got any plans for this weekend?', '이번 주말에 계획 있어?'],
  ['last-weekend', '지난 주말에 한 일', 'How was your weekend? Do anything fun?', '주말 어땠어? 재밌는 거 했어?'],
  ['lunch', '오늘 점심 메뉴', 'What did you have for lunch today?', '오늘 점심 뭐 먹었어?'],
  ['dinner', '오늘 저녁 메뉴 고민', "What are you thinking of having for dinner?", '저녁 뭐 먹을 생각이야?'],
  ['coffee', '커피와 카페 취향', 'Are you a coffee person? How do you take it?', '너 커피 좋아해? 어떻게 마셔?'],
  ['workout', '요즘 하는 운동', 'Are you working out these days?', '요즘 운동해?'],
  ['sleep', '어젯밤 잠은 잘 잤는지', 'Did you sleep well last night?', '어젯밤에 잘 잤어?'],
  ['morning', '오늘 아침 루틴', 'How did your morning go today?', '오늘 아침은 어땠어?'],
  ['commute', '출퇴근길 이야기', "How's your commute these days?", '요즘 출퇴근길은 어때?'],
  ['work-busy', '요즘 회사 일', 'Is work keeping you busy lately?', '요즘 일 많이 바빠?'],
  ['coworker', '동료와 있었던 일', 'Anything funny happen with your coworkers lately?', '요즘 동료들이랑 웃긴 일 있었어?'],
  ['stress', '스트레스 푸는 방법', 'What do you usually do when you’re stressed out?', '스트레스 받으면 보통 뭐 해?'],
  ['tired', '요즘 피곤한 이유', 'You look a bit tired. Long week?', '좀 피곤해 보인다. 힘든 한 주였어?'],
  ['drama', '요즘 보는 드라마·예능', 'Are you watching any good shows lately?', '요즘 재밌는 거 보는 거 있어?'],
  ['movie', '최근에 본 영화', 'Seen any good movies lately?', '최근에 괜찮은 영화 봤어?'],
  ['music', '요즘 듣는 노래', "What kind of music are you into these days?", '요즘 어떤 노래 들어?'],
  ['book', '읽고 있는 책', 'Are you reading anything right now?', '요즘 읽는 책 있어?'],
  ['youtube', '요즘 빠진 유튜브', 'Any YouTube channels you’re hooked on?', '요즘 빠진 유튜브 채널 있어?'],
  ['phone', '휴대폰 사용 습관', 'How much time do you spend on your phone a day?', '하루에 휴대폰 얼마나 봐?'],
  ['weather', '오늘 날씨', "Can you believe this weather today?", '오늘 날씨 실화야?'],
  ['season', '좋아하는 계절', "What's your favorite season and why?", '제일 좋아하는 계절이 뭐야? 왜?'],
  ['travel-next', '다음에 가고 싶은 여행지', "Where do you want to travel next?", '다음엔 어디로 여행 가고 싶어?'],
  ['travel-last', '마지막으로 다녀온 여행', 'Where was the last place you traveled to?', '마지막으로 여행 간 데가 어디야?'],
  ['vacation', '휴가 계획', 'Do you have any time off coming up?', '곧 휴가 있어?'],
  ['cooking', '집에서 해 먹는 요리', 'Do you cook at home much?', '집에서 요리 자주 해?'],
  ['delivery', '배달 음식', "What's your go-to delivery food?", '제일 자주 시켜 먹는 배달 음식이 뭐야?'],
  ['snack', '요즘 꽂힌 간식', 'Any snacks you’re obsessed with right now?', '요즘 꽂힌 간식 있어?'],
  ['cafe-study', '카페에서 공부·일하기', 'Do you like working at cafes?', '카페에서 일하거나 공부하는 거 좋아해?'],
  ['english', '영어 공부 근황', "How's your English study going?", '영어 공부는 어떻게 돼 가?'],
  ['new-hobby', '새로 해 보고 싶은 취미', 'Is there a hobby you want to try?', '해 보고 싶은 취미 있어?'],
  ['hobby', '요즘 즐기는 취미', 'What do you do for fun these days?', '요즘 재미로 뭐 해?'],
  ['friend', '최근에 만난 친구', 'Have you caught up with any friends lately?', '요즘 친구들 만났어?'],
  ['family', '가족과 보낸 시간', 'Did you get to spend time with your family recently?', '최근에 가족이랑 시간 보냈어?'],
  ['pet', '반려동물 이야기', 'Do you have a pet, or want one?', '반려동물 키워? 아니면 키우고 싶어?'],
  ['cleaning', '집안일·청소', 'Did you get any chores done this week?', '이번 주에 집안일 좀 했어?'],
  ['shopping', '쇼핑 습관', 'Are you more of an online or in-store shopper?', '온라인 쇼핑파야, 매장 쇼핑파야?'],
  ['money', '요즘 아끼는 것·쓰는 것', 'Are you trying to save money on anything lately?', '요즘 아끼려고 하는 거 있어?'],
  ['regret-buy', '사고 후회한 물건', 'Ever bought something you totally regretted?', '사고 나서 완전 후회한 물건 있어?'],
  ['health', '건강 챙기는 습관', 'Are you doing anything to stay healthy?', '건강 챙기려고 하는 거 있어?'],
  ['cold', '감기·컨디션', "How are you feeling? I heard a cold's going around.", '컨디션 어때? 요즘 감기 돈다던데.'],
  ['late', '늦잠·지각한 날', 'Have you ever overslept and been really late?', '늦잠 자서 엄청 늦은 적 있어?'],
  ['plans-cancel', '갑자기 취소된 약속', 'Have any plans fallen through lately?', '최근에 약속 깨진 적 있어?'],
  ['birthday', '생일·기념일', 'How do you usually celebrate your birthday?', '생일은 보통 어떻게 보내?'],
  ['gift', '받고 싶은 선물', "What's the best gift you've ever gotten?", '지금까지 받은 최고의 선물이 뭐야?'],
  ['restaurant', '가 보고 싶은 맛집', 'Know any good restaurants around here?', '이 근처에 괜찮은 맛집 알아?'],
  ['weekend-lazy', '집에서 뒹굴거린 하루', 'Do you ever just stay in bed all day?', '하루 종일 침대에만 있는 날 있어?'],
  ['goal-month', '이번 달 목표', 'Do you have any goals for this month?', '이번 달 목표 있어?'],
  ['habit', '고치고 싶은 습관', 'Is there a habit you want to break?', '고치고 싶은 습관 있어?'],
  ['childhood', '어릴 때 추억', 'What did you love doing as a kid?', '어릴 때 뭐 하는 거 좋아했어?'],
  ['dream-job', '해 보고 싶은 일', 'If you could have any job, what would it be?', '아무 일이나 할 수 있다면 뭐 하고 싶어?'],
  ['moving', '이사·동네 이야기', 'How do you like your neighborhood?', '너네 동네 어때?'],
  ['walk', '산책·나들이', 'Do you go for walks often?', '산책 자주 해?'],
  ['rainy-day', '비 오는 날 하는 일', 'What do you like to do on rainy days?', '비 오는 날엔 뭐 하는 거 좋아해?'],
  ['night-owl', '아침형 vs 저녁형', 'Are you a morning person or a night owl?', '아침형이야, 저녁형이야?'],
  ['app', '요즘 자주 쓰는 앱', 'What app do you use the most these days?', '요즘 제일 많이 쓰는 앱이 뭐야?'],
  ['small-win', '오늘 잘한 일 하나', 'Tell me one good thing that happened today!', '오늘 좋았던 일 하나만 말해 줘!'],
  ['tomorrow', '내일 할 일', "What's on your plate for tomorrow?", '내일은 뭐 해야 해?'],
];

export const TOPICS: Topic[] = RAW.map(([id, ko, en, enKo]) => ({ id, ko, en, enKo }));
export const TOPICS_PER_DAY = 5;

/** 같은 날 같은 순서 (round = 🔄 다른 주제 누른 횟수) — 하루 안에서는 겹치지 않게 다음 5개씩 */
export function topicsFor(dateKey: string, round = 0, n = TOPICS_PER_DAY): Topic[] {
  const rnd = seeded(`topics|${dateKey}`);
  const order = [...TOPICS];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const start = (round * n) % order.length;
  return Array.from({ length: n }, (_, k) => order[(start + k) % order.length]);
}

export const topicById = (id: string) => TOPICS.find((t) => t.id === id);
