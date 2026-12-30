/**
 * ✍️ 연습 모드용 — 청크별로 미리 준비한 한국어 상황 예문 + 영어 정답 (AI 0회 · 바로 뜸)
 *
 * - chunk: 기본형 (화면 표시용). aliases: 같은 청크로 볼 다른 형태 (대화문에 나오는 활용형 등)
 * - items: 실제로 자주 쓰는 상황 3개 — ko(하고 싶은 말) → en(원어민 정답, 한 문장)
 * - 대화문 청크와 맞추기: 소문자·문장부호·~/something/someone 자리표시를 빼고 단어로 비교 (services/quickRecord/prepared.ts)
 *
 * 새 청크를 넣을 때: 한 항목 = 한 문장(1카드 = 1문장), 한국어는 번역투 없이 실제로 할 말로.
 */
export interface ChunkPracticeEntry {
  chunk: string;
  aliases?: string[];
  items: { ko: string; en: string }[];
}

export const CHUNK_PRACTICE: ChunkPracticeEntry[] = [
  // ── 샘플 대화문 청크 ──
  {
    chunk: 'grab a bite',
    items: [
      { ko: '퇴근하고 간단히 뭐 좀 먹을래?', en: 'Do you want to grab a bite after work?' },
      { ko: '회의 전에 빨리 뭐 좀 먹고 올게.', en: "I'll grab a quick bite before the meeting." },
      { ko: '공항 가는 길에 간단히 먹자.', en: "Let's grab a bite on the way to the airport." },
    ],
  },
  {
    chunk: "I'm down for",
    aliases: ['down for'],
    items: [
      { ko: '난 뭐든 좋아.', en: "I'm down for anything." },
      { ko: '이번 주말에 등산 가는 거 완전 찬성이야.', en: "I'm totally down for a hike this weekend." },
      { ko: '오늘 밤엔 매운 거 먹어도 괜찮아.', en: "I'm down for something spicy tonight." },
    ],
  },
  {
    chunk: 'take your word for it',
    aliases: ['take my word for it', "take someone's word for it"],
    items: [
      { ko: '먹어 본 적은 없지만 네 말 믿어 볼게.', en: "I've never tried it, but I'll take your word for it." },
      { ko: '내 말 믿어, 그 영화 진짜 재밌어.', en: 'Take my word for it, that movie is really good.' },
      { ko: '알았어, 이번엔 네 말 믿을게.', en: "Okay, I'll take your word for it this time." },
    ],
  },
  {
    chunk: "can't go wrong with",
    aliases: ['go wrong with'],
    items: [
      { ko: '선물로 커피 쿠폰은 무조건 괜찮아.', en: "You can't go wrong with a coffee gift card." },
      { ko: '처음 가는 식당이면 대표 메뉴 시키면 돼.', en: "You can't go wrong with the house special." },
      { ko: '면접 때는 깔끔한 셔츠가 제일 무난해.', en: "You can't go wrong with a clean shirt for an interview." },
    ],
  },
  {
    chunk: 'slip my mind',
    aliases: ['slipped my mind', 'slip your mind', 'slip someone mind'],
    items: [
      { ko: '미안, 답장하는 거 완전히 깜빡했어.', en: 'Sorry, it completely slipped my mind to text you back.' },
      { ko: '오늘이 엄마 생신인 걸 깜빡할 뻔했어.', en: "Mom's birthday almost slipped my mind." },
      { ko: '비밀번호가 기억이 안 나.', en: 'The password just slipped my mind.' },
    ],
  },
  {
    chunk: 'running behind',
    aliases: ['run behind', 'running a bit behind', 'running late'],
    items: [
      { ko: '나 10분쯤 늦을 것 같아.', en: "I'm running about ten minutes behind." },
      { ko: '오늘 일정이 전부 밀리고 있어.', en: "Everything's running behind today." },
      { ko: '프로젝트가 예정보다 좀 늦어지고 있어요.', en: "The project is running a little behind schedule." },
    ],
  },
  {
    chunk: 'not a big deal',
    aliases: ['no big deal', "it's not a big deal"],
    items: [
      { ko: '괜찮아, 별일 아니야.', en: "Don't worry, it's not a big deal." },
      { ko: '좀 늦어도 크게 상관없어.', en: "It's not a big deal if you're a little late." },
      { ko: '그거 그렇게 대수로운 일 아니야.', en: "Honestly, it's not that big of a deal." },
    ],
  },
  {
    chunk: "I've been meaning to",
    aliases: ['been meaning to'],
    items: [
      { ko: '안 그래도 너한테 연락하려고 했었어.', en: "I've been meaning to call you." },
      { ko: '그 책 읽어 보려고 계속 생각만 했어.', en: "I've been meaning to read that book." },
      { ko: '헬스장 다시 다니려고 마음만 먹고 있어.', en: "I've been meaning to get back to the gym." },
    ],
  },
  {
    chunk: 'need a hand',
    aliases: ['give me a hand', 'give someone a hand', 'lend a hand'],
    items: [
      { ko: '이 박스 옮기는 거 좀 도와줄래?', en: 'Can you give me a hand with these boxes?' },
      { ko: '도와줄 거 있으면 말해.', en: 'Let me know if you need a hand.' },
      { ko: '저녁 준비하는 거 도와줄까?', en: 'Do you need a hand with dinner?' },
    ],
  },
  {
    chunk: 'That makes two of us',
    aliases: ['makes two of us'],
    items: [
      { ko: '(상대가 "나 완전 피곤해"라고 할 때) 나도 그래.', en: 'That makes two of us.' },
      { ko: '나도 월요일 싫어, 너만 그런 거 아니야.', en: "If you hate Mondays, that makes two of us." },
      { ko: '나도 무슨 말인지 하나도 모르겠어.', en: "If you're confused, that makes two of us." },
    ],
  },

  // ── 자주 쓰는 회화 청크 ──
  {
    chunk: 'figure out',
    aliases: ['figure something out', 'figure it out', 'figured out'],
    items: [
      { ko: '이거 어떻게 하는지 아직 모르겠어.', en: "I still can't figure out how to do this." },
      { ko: '걱정 마, 같이 방법 찾아보자.', en: "Don't worry, we'll figure it out together." },
      { ko: '주말에 뭐 할지 아직 정하는 중이야.', en: "I'm still figuring out what to do this weekend." },
    ],
  },
  {
    chunk: 'at the end of the day',
    items: [
      { ko: '결국 중요한 건 네가 행복한 거야.', en: "At the end of the day, what matters is that you're happy." },
      { ko: '뭐니 뭐니 해도 결국 선택은 네 몫이야.', en: "At the end of the day, it's your call." },
      { ko: '결국엔 다 경험이 되는 거야.', en: "At the end of the day, it's all experience." },
    ],
  },
  {
    chunk: 'call it a day',
    items: [
      { ko: '오늘은 여기까지 하자.', en: "Let's call it a day." },
      { ko: '너무 피곤해서 오늘은 그만해야겠어.', en: "I'm so tired, I think I'll call it a day." },
      { ko: '이것만 끝내고 마무리하자.', en: "Let's finish this and call it a day." },
    ],
  },
  {
    chunk: 'end up',
    aliases: ['end up ~ing', 'ended up', 'end up doing'],
    items: [
      { ko: '결국 집에서 넷플릭스 봤어.', en: 'I ended up watching Netflix at home.' },
      { ko: '잠깐 쉬려다가 결국 잠들었어.', en: 'I was just going to rest, but I ended up falling asleep.' },
      { ko: '그렇게 쓰다간 돈 다 쓰게 될 거야.', en: "You'll end up spending all your money." },
    ],
  },
  {
    chunk: 'be up for',
    aliases: ['up for', 'are you up for'],
    items: [
      { ko: '오늘 저녁에 영화 볼 생각 있어?', en: 'Are you up for a movie tonight?' },
      { ko: '나 오늘은 나갈 기분 아니야.', en: "I'm not really up for going out today." },
      { ko: '이따 산책 갈래?', en: 'Are you up for a walk later?' },
    ],
  },
  {
    chunk: 'could use',
    aliases: ['could really use', 'i could use'],
    items: [
      { ko: '커피 한잔 진짜 마시고 싶다.', en: 'I could really use a coffee right now.' },
      { ko: '나 좀 쉬어야 할 것 같아.', en: 'I could use a break.' },
      { ko: '이거 좀 도와주면 좋겠어.', en: 'I could use some help with this.' },
    ],
  },
  {
    chunk: 'look forward to',
    aliases: ['looking forward to', 'look forward to ~ing'],
    items: [
      { ko: '이번 여행 진짜 기대돼.', en: "I'm really looking forward to this trip." },
      { ko: '다음 주에 보는 거 기대할게.', en: 'I look forward to seeing you next week.' },
      { ko: '주말만 손꼽아 기다리고 있어.', en: "I'm just looking forward to the weekend." },
    ],
  },
  {
    chunk: 'get used to',
    aliases: ['used to ~ing', 'getting used to'],
    items: [
      { ko: '새 회사에 아직 적응 중이야.', en: "I'm still getting used to my new job." },
      { ko: '아침 일찍 일어나는 거 곧 익숙해질 거야.', en: "You'll get used to waking up early." },
      { ko: '키보드가 바뀌어서 적응이 안 돼.', en: "I can't get used to this new keyboard." },
    ],
  },
  {
    chunk: 'make it',
    aliases: ['can make it', "can't make it"],
    items: [
      { ko: '미안, 오늘 모임에 못 갈 것 같아.', en: "Sorry, I can't make it tonight." },
      { ko: '7시까지 올 수 있어?', en: 'Can you make it by seven?' },
      { ko: '다행히 기차 시간에 딱 맞췄어.', en: 'Luckily, I made it just in time for the train.' },
    ],
  },
  {
    chunk: 'catch up',
    aliases: ['catch up with', 'catch up on'],
    items: [
      { ko: '언제 만나서 밀린 얘기 좀 하자.', en: "Let's get together and catch up sometime." },
      { ko: '주말에 밀린 잠 좀 자야겠어.', en: 'I need to catch up on sleep this weekend.' },
      { ko: '밀린 일 처리하느라 바빴어.', en: "I've been busy catching up on work." },
    ],
  },
  {
    chunk: 'keep in mind',
    aliases: ['bear in mind'],
    items: [
      { ko: '그 가게 일찍 닫는다는 거 기억해 둬.', en: 'Keep in mind that the store closes early.' },
      { ko: '알았어, 기억해 둘게.', en: "Got it, I'll keep that in mind." },
      { ko: '주말엔 사람 많다는 거 염두에 둬.', en: 'Keep in mind it gets crowded on weekends.' },
    ],
  },
  {
    chunk: 'it depends on',
    aliases: ['depends on'],
    items: [
      { ko: '그건 날씨에 따라 달라.', en: 'It depends on the weather.' },
      { ko: '그날그날 기분에 따라 달라.', en: 'It depends on my mood that day.' },
      { ko: '가격에 따라 살지 말지 정할래.', en: "It depends on the price, I guess." },
    ],
  },
  {
    chunk: 'feel like',
    aliases: ['feel like ~ing', "don't feel like"],
    items: [
      { ko: '오늘은 아무것도 하기 싫어.', en: "I don't feel like doing anything today." },
      { ko: '갑자기 치킨이 너무 먹고 싶다.', en: 'I really feel like fried chicken right now.' },
      { ko: '산책하고 싶은 기분이야.', en: 'I feel like going for a walk.' },
    ],
  },
  {
    chunk: 'have a hard time',
    aliases: ['had a hard time', 'have a hard time ~ing'],
    items: [
      { ko: '요즘 잠드는 게 너무 힘들어.', en: "I'm having a hard time falling asleep these days." },
      { ko: '그 사람 말 알아듣기가 어려웠어.', en: 'I had a hard time understanding him.' },
      { ko: '아침에 일어나기가 힘들어.', en: 'I have a hard time getting up in the morning.' },
    ],
  },
  {
    chunk: 'no wonder',
    items: [
      { ko: '어쩐지 피곤하더라, 세 시간밖에 못 잤어.', en: "No wonder I'm tired, I only slept three hours." },
      { ko: '어쩐지 조용하더라.', en: "No wonder it's so quiet." },
      { ko: '그래서 사람이 그렇게 많았구나.', en: 'No wonder it was so crowded.' },
    ],
  },
  {
    chunk: 'by the way',
    items: [
      { ko: '그런데 내일 몇 시에 만나?', en: 'By the way, what time are we meeting tomorrow?' },
      { ko: '아 그리고, 네 우산 나한테 있어.', en: 'Oh, by the way, I have your umbrella.' },
      { ko: '그나저나 그 영화 봤어?', en: 'By the way, did you see that movie?' },
    ],
  },
  {
    chunk: 'on my way',
    aliases: ['on the way', "i'm on my way"],
    items: [
      { ko: '지금 가는 중이야.', en: "I'm on my way." },
      { ko: '오는 길에 우유 좀 사다 줄래?', en: 'Can you pick up some milk on your way?' },
      { ko: '퇴근길에 전화할게.', en: "I'll call you on my way home." },
    ],
  },
  {
    chunk: 'get the hang of',
    aliases: ['getting the hang of', 'got the hang of'],
    items: [
      { ko: '이제 좀 감 잡은 것 같아.', en: "I think I'm getting the hang of it." },
      { ko: '금방 요령 생길 거야.', en: "You'll get the hang of it soon." },
      { ko: '운전은 아직 감이 안 와.', en: "I haven't gotten the hang of driving yet." },
    ],
  },
  {
    chunk: 'it turns out',
    aliases: ['turns out', 'turned out'],
    items: [
      { ko: '알고 보니 그 가게 오늘 휴무였어.', en: 'It turns out the shop was closed today.' },
      { ko: '알고 보니 우리 같은 학교 나왔더라.', en: 'Turns out we went to the same school.' },
      { ko: '생각보다 훨씬 쉬웠어.', en: 'It turned out to be much easier than I thought.' },
    ],
  },
  {
    chunk: 'make sense',
    aliases: ['makes sense', 'that makes sense'],
    items: [
      { ko: '아, 이제 이해가 된다.', en: 'Oh, that makes sense now.' },
      { ko: '그건 좀 말이 안 되는 것 같아.', en: "That doesn't really make sense to me." },
      { ko: '일찍 출발하는 게 맞는 것 같아.', en: 'It makes sense to leave early.' },
    ],
  },
  {
    chunk: 'run out of',
    aliases: ['ran out of', 'running out of'],
    items: [
      { ko: '휴대폰 배터리가 다 떨어져 가.', en: "My phone's running out of battery." },
      { ko: '커피가 다 떨어졌어.', en: 'We ran out of coffee.' },
      { ko: '시간이 얼마 안 남았어.', en: "We're running out of time." },
    ],
  },
  {
    chunk: 'take a rain check',
    aliases: ['rain check'],
    items: [
      { ko: '미안, 오늘은 다음으로 미뤄도 될까?', en: 'Sorry, can I take a rain check on tonight?' },
      { ko: '이번엔 패스하고 다음에 꼭 가자.', en: "I'll take a rain check, but let's definitely go next time." },
      { ko: '커피는 다음에 마시자.', en: "Can we take a rain check on coffee?" },
    ],
  },
  {
    chunk: 'hang out',
    aliases: ['hang out with', 'hung out'],
    items: [
      { ko: '주말에 같이 놀자.', en: "Let's hang out this weekend." },
      { ko: '어제 친구들이랑 카페에서 놀았어.', en: 'I hung out with my friends at a cafe yesterday.' },
      { ko: '요즘 누구랑 자주 어울려?', en: 'Who do you usually hang out with these days?' },
    ],
  },
  {
    chunk: 'get back to',
    aliases: ['get back to you', 'get back to me'],
    items: [
      { ko: '확인해 보고 다시 연락드릴게요.', en: "Let me check and get back to you." },
      { ko: '내일까지 답 줄 수 있어?', en: 'Can you get back to me by tomorrow?' },
      { ko: '이제 다시 일하러 가야겠다.', en: 'I should get back to work.' },
    ],
  },
  {
    chunk: 'work out',
    aliases: ['worked out', 'working out'],
    items: [
      { ko: '다 잘 풀릴 거야.', en: "Everything will work out." },
      { ko: '요즘 아침마다 운동해.', en: "I've been working out every morning." },
      { ko: '결국 계획대로 잘 됐어.', en: 'It all worked out in the end.' },
    ],
  },
  {
    chunk: 'come up with',
    aliases: ['came up with'],
    items: [
      { ko: '좋은 아이디어가 안 떠올라.', en: "I can't come up with a good idea." },
      { ko: '그 이름 누가 생각해 낸 거야?', en: 'Who came up with that name?' },
      { ko: '내일까지 방법을 생각해 볼게.', en: "I'll come up with something by tomorrow." },
    ],
  },
  {
    chunk: 'stressed out',
    aliases: ['stressed out about'],
    items: [
      { ko: '요즘 일 때문에 너무 스트레스 받아.', en: "I'm so stressed out about work these days." },
      { ko: '시험 때문에 스트레스 받지 마.', en: "Don't get too stressed out about the exam." },
      { ko: '이사 준비하느라 완전 지쳤어.', en: "I'm totally stressed out from getting ready to move." },
    ],
  },
  {
    chunk: 'worn out',
    aliases: ['wiped out', 'exhausted'],
    items: [
      { ko: '오늘 너무 녹초야.', en: "I'm completely worn out today." },
      { ko: '야근 때문에 완전 지쳤어.', en: "I'm wiped out from working late." },
      { ko: '애들이랑 놀아 주느라 진이 빠졌어.', en: "I'm worn out from playing with the kids." },
    ],
  },
  {
    chunk: 'pick up',
    aliases: ['pick someone up', 'pick you up', 'picked up'],
    items: [
      { ko: '7시에 데리러 갈게.', en: "I'll pick you up at seven." },
      { ko: '오는 길에 빵 좀 사 올게.', en: "I'll pick up some bread on the way." },
      { ko: '여행 가서 영어 좀 늘었어.', en: 'I picked up some English on my trip.' },
    ],
  },
  {
    chunk: 'how come',
    items: [
      { ko: '왜 어제 안 왔어?', en: "How come you didn't come yesterday?" },
      { ko: '왜 그렇게 일찍 일어났어?', en: 'How come you got up so early?' },
      { ko: '어떻게 아무도 몰랐지?', en: 'How come nobody knew?' },
    ],
  },
  {
    chunk: 'I was wondering if',
    aliases: ['wondering if', 'was wondering if'],
    items: [
      { ko: '혹시 내일 시간 있나 해서요.', en: 'I was wondering if you were free tomorrow.' },
      { ko: '혹시 이것 좀 도와줄 수 있나 해서.', en: 'I was wondering if you could help me with this.' },
      { ko: '혹시 자리 바꿔 주실 수 있을까요?', en: 'I was wondering if we could switch seats.' },
    ],
  },
  {
    chunk: 'to be honest',
    aliases: ['honestly'],
    items: [
      { ko: '솔직히 좀 실망했어.', en: "To be honest, I was a little disappointed." },
      { ko: '솔직히 말하면 아직 결정 못 했어.', en: "To be honest, I haven't decided yet." },
      { ko: '솔직히 그 영화 별로였어.', en: "To be honest, I didn't like that movie." },
    ],
  },
  {
    chunk: 'sort of',
    aliases: ['kind of'],
    items: [
      { ko: '좀 피곤한 것 같아.', en: "I'm kind of tired." },
      { ko: '응, 어느 정도는 그런 셈이야.', en: "Yeah, sort of." },
      { ko: '약간 배고픈데 뭐 좀 먹을까?', en: "I'm kind of hungry, so do you want to get something?" },
    ],
  },
  {
    chunk: 'used to',
    aliases: ['i used to'],
    items: [
      { ko: '예전엔 매일 아침 달렸었어.', en: 'I used to run every morning.' },
      { ko: '여기 원래 카페였잖아.', en: 'This used to be a cafe.' },
      { ko: '어릴 땐 채소를 싫어했었어.', en: 'I used to hate vegetables as a kid.' },
    ],
  },
  {
    chunk: 'what do you mean',
    items: [
      { ko: '그게 무슨 말이야?', en: 'What do you mean?' },
      { ko: '취소됐다니, 무슨 소리야?', en: 'What do you mean it got canceled?' },
      { ko: '다시 해야 한다는 게 무슨 뜻이에요?', en: 'What do you mean we have to do it again?' },
    ],
  },
];
