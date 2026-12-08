"use strict";

var canvas, gl, program;
var rectangleBuffer, circleBuffer;                                                                              // 사각형, 원형 정점 버퍼 객체
var vPositionLoc, uTranslationLoc, uScaleLoc, uColorLoc;
var rectangleVertices, circleData;
var segments = 40;                                                                                              // 원형 근사를 위한 부채꼴 분할 수
var lastTime = 0;                                                                                               // 이전 프레임 시각

// 패들, 공, 벽돌 설정 및 게임 상태 변수
var paddle = { x: 0.0, y: -0.85, width: 0.25, height: 0.045, speed: 0.9 };                                      // 패들 위치, 크기, 이동 속도
var ball = { x: 0.0, y: -0.72, radius: 0.022, vx: 0.48, vy: 0.60 };                                             // 공 위치, 반지름, 속도
var brickConfig = { rows: 5, cols: 9, width: 0.17, height: 0.065, gapX: 0.025, gapY: 0.025, startY: 0.82 };     // 벽돌 격자 설정
var bricks = [];                                                                                                // 벽돌 객체
var score = 0;                                                                                                  // 현재 점수
var lives = 3;                                                                                                  // 남은 목숨
var gameStarted = false, gamePaused = false, gameOver = false, gameWon = false;                                 // 게임 진행 상태 플래그
var keys = {};                                                                                                  // 현재 눌려 있는 키 상태 저장 객체

// WebGL 초기화, 셰이더 설정, 버퍼 생성 및 이벤트 등록
window.onload = function init()
{
    canvas = document.getElementById("gl-canvas");
    gl = WebGLUtils.setupWebGL(canvas);
    if (!gl)
    {
        alert("WebGL isn't available");
    }

    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0.0, 0.0, 0.0, 1.0);

    program = initShaders(gl, "vertex-shader", "fragment-shader");
    gl.useProgram(program);

    // 셰이더에서 사용할 정점 속성과 유니폼 변수의 위치
    vPositionLoc = gl.getAttribLocation(program, "vPosition");
    uTranslationLoc = gl.getUniformLocation(program, "uTranslation");
    uScaleLoc = gl.getUniformLocation(program, "uScale");
    uColorLoc = gl.getUniformLocation(program, "uColor");

    // 사각형 및 원형 정점 버퍼 생성
    rectangleVertices = flatten([                               // 중심 (0,0), 한 변 길이 1인 단위 사각형(삼각형 2개)
        vec2(-0.5, -0.5), vec2(0.5, -0.5), vec2(0.5, 0.5),
        vec2(-0.5, -0.5), vec2(0.5, 0.5), vec2(-0.5, 0.5)
    ]);

    var circlePts = [vec2(0.0, 0.0)];                                       
    for (var i = 0; i <= segments; i++)                                     // 원주에 위치하는 정점을 계산하여 삼각형 부채꼴 형태로 원 구성
    {
        var angle = i * 2.0 * Math.PI / segments;
        circlePts.push(vec2(Math.cos(angle), Math.sin(angle)));
    }
    circleData = flatten(circlePts);                                        // WebGL에서 사용할 수 있는 형태로 변환

    // 사각형 정점 버퍼
    rectangleBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, rectangleBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, rectangleVertices, gl.STATIC_DRAW);

    // 원 정점 버퍼
    circleBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, circleBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, circleData, gl.STATIC_DRAW);

    gl.enableVertexAttribArray(vPositionLoc);

    createBricks();
    resetBall();
    updateUI();

    // 이벤트 등록
    document.getElementById("startBtn").onclick = startGame;
    document.getElementById("pauseBtn").onclick = pauseGame;
    document.getElementById("restartBtn").onclick = restartGame;

    window.addEventListener("keydown", function(event)                                              // 키 누를경우 true
    {
        if (event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === " ")           // 방향키, 스페이스바 입력 시 
        {
            event.preventDefault();                                                                 // 브라우저가 기본적으로 수행하는 동작을 막음
        }
        keys[event.key.toLowerCase()] = true;
    });

    window.addEventListener("keyup", function(event)                                                // 키 놓을경우 false
    {
        keys[event.key.toLowerCase()] = false;
    });

    window.addEventListener("blur", function()                                                      // 브라우저 창의 포커스가 사라지면 입력 상태 초기화    
    {
        keys = {};
    });

    canvas.addEventListener("mousemove", function(event)                                            // 마우스 이동 위치에 따라 패들의 x좌표 변경
    {
        // 일시 정지 또는 게임 종료 상태에서는 패들 이동 제한
        if (gamePaused || gameOver || gameWon)
        {
            return;
        }
        var rect = canvas.getBoundingClientRect();                                                  // 마우스 좌표를 WebGL에서 사용할 수 있게 변환
        paddle.x = ((event.clientX - rect.left) / rect.width) * 2.0 - 1.0;
        limitPaddle();
        if (!gameStarted)
        {
            ball.x = paddle.x;                                                                      // 게임 시작 전에는 패들 위치에 공이 함께 이동
        }
    });

    render(performance.now());
};

// 격자 형태 벽돌 생성
function createBricks()
{
    bricks = [];

    // 전체 벽돌 영역의 너비 계산
    var totalWidth = brickConfig.cols * brickConfig.width + (brickConfig.cols - 1) * brickConfig.gapX;
    var startX = -totalWidth * 0.5 + brickConfig.width * 0.5;                                       // 첫 번째 벽돌의 중심 x좌표 계산
    var rowColors = [                                                                               // 벽돌 색상 설정
        vec4(1.0, 0.25, 0.25, 1.0), vec4(1.0, 0.55, 0.15, 1.0), vec4(1.0, 0.85, 0.20, 1.0),
        vec4(0.2, 0.80, 0.45, 1.0), vec4(0.2, 0.55, 1.00, 1.0)
    ];

    for (var row = 0; row < brickConfig.rows; row++)
    {
        for (var col = 0; col < brickConfig.cols; col++)
        {
            bricks.push({
                x: startX + col * (brickConfig.width + brickConfig.gapX),                           // 열 위치 계산
                y: brickConfig.startY - row * (brickConfig.height + brickConfig.gapY),              // 행 위치 계산
                width: brickConfig.width,
                height: brickConfig.height,
                active: true,                                                                       // 파괴 여부
                color: rowColors[row]
            });
        }
    }
    updateUI();
}

// 도형 렌더링 함수
function drawShape(buffer, mode, count, x, y, sx, sy, color)
{
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.vertexAttribPointer(vPositionLoc, 2, gl.FLOAT, false, 0, 0);
    gl.uniform2fv(uTranslationLoc, flatten(vec2(x, y)));
    gl.uniform2fv(uScaleLoc, flatten(vec2(sx, sy)));
    gl.uniform4fv(uColorLoc, flatten(color));
    gl.drawArrays(mode, 0, count);
}

// 사각형 렌더링
function drawRectangle(x, y, width, height, color)
{
    drawShape(rectangleBuffer, gl.TRIANGLES, 6, x, y, width, height, color);
}

// 원형 렌더링
function drawCircle(x, y, radius, color)
{
    drawShape(circleBuffer, gl.TRIANGLE_FAN, segments + 2, x, y, radius, radius, color);    // 삼각형 부채꼴을 이용하여 원 출력
}

// 패들 이동 범위 제한
function limitPaddle()
{
    var limit = 1.0 - paddle.width * 0.5;
    paddle.x = Math.max(-limit, Math.min(limit, paddle.x));                                 // 패들의 x좌표를 화면 내부 범위로 제한
}

function updatePaddle(deltaTime)
{
    if (gamePaused || gameOver || gameWon)                                                  // 일시 정지 또는 게임 종료 상태에서는 패들 이동 중단
    {
        return;
    }
    if (keys["arrowleft"] || keys["a"]) paddle.x -= paddle.speed * deltaTime;               // 왼쪽 방향키, a키 입력
    if (keys["arrowright"] || keys["d"]) paddle.x += paddle.speed * deltaTime;              // 오른쪽 방향키, d키 입력
    limitPaddle();
    if (!gameStarted) ball.x = paddle.x;                                                    // 게임 시작 전에는 공이 패들 위치에 함께 이동
}

// 원과 사각형 충돌 판별
function circleRectangleCollision(circle, rect)
{
    // 원의 중심에서 사각형의 가장 가까운 점을 계산
    var closestX = Math.max(rect.x - rect.width * 0.5, Math.min(circle.x, rect.x + rect.width * 0.5));
    var closestY = Math.max(rect.y - rect.height * 0.5, Math.min(circle.y, rect.y + rect.height * 0.5));
    // 원의 중심과 가장 가까운 점 사이의 거리 계산
    var dx = circle.x - closestX;
    var dy = circle.y - closestY;
    return dx * dx + dy * dy <= circle.radius * circle.radius;                              // 거리가 원의 반지름 이하이면 충돌로 판단
}

// 벽면 반사 처리
function checkWallCollision()
{
    // 왼쪽, 오른쪽, 위쪽 벽에 각각 충돌하면 반대 방향으로 반사되도록 값의 부호를 반전
    if (ball.x - ball.radius <= -1.0) { ball.x = -1.0 + ball.radius; ball.vx = Math.abs(ball.vx); }
    if (ball.x + ball.radius >= 1.0) { ball.x = 1.0 - ball.radius; ball.vx = -Math.abs(ball.vx); }
    if (ball.y + ball.radius >= 1.0) { ball.y = 1.0 - ball.radius; ball.vy = -Math.abs(ball.vy); }
}

// 패들 충돌 및 반사각 계산
function checkPaddleCollision()
{
    if (ball.vy < 0.0 && circleRectangleCollision(ball, paddle))                                        // 공이 패들과 충돌한 경우
    {
        ball.y = paddle.y + paddle.height * 0.5 + ball.radius;                                          // 공이 패들 위쪽에 위치하도록
        var hitPosition = Math.max(-0.95, Math.min(0.95, (ball.x - paddle.x) / (paddle.width * 0.5)));  // 패들 중심에서 충돌 지점까지의 상대적인 위치 계산(음수면 왼쪽, 양수면 오른쪽)
        var angle = hitPosition * Math.PI / 3.0;                                                        // 공의 반사각
        var speed = Math.sqrt(ball.vx * ball.vx + ball.vy * ball.vy);                                   // 충돌 전 공의 이동 속도
        // 충돌 후 속도 계산
        ball.vx = speed * Math.sin(angle);
        ball.vy = speed * Math.cos(angle);
    }
}

// 벽돌 충돌 처리 및 점수 누적
function checkBrickCollision()
{
    for (var i = 0; i < bricks.length; i++)
    {
        var brick = bricks[i];
        if (!brick.active || !circleRectangleCollision(ball, brick)) continue;

        brick.active = false;                                                                       // 충돌한 벽돌 비활성화 및 점수 10점 증가
        score += 10;

        var halfWidth = brick.width * 0.5;
        var halfHeight = brick.height * 0.5;

        // x축과 y축 방향의 겹침 정도 계산
        var overlapX = halfWidth + ball.radius - Math.abs(ball.x - brick.x);
        var overlapY = halfHeight + ball.radius - Math.abs(ball.y - brick.y);

        // 겹침 정도가 작은 축을 기준으로 공의 반사 방향 결정
        if (overlapX < overlapY)
        {
            ball.vx *= -1.0;
            ball.x = brick.x + Math.sign(ball.x - brick.x) * (halfWidth + ball.radius);
        }
        else
        {
            ball.vy *= -1.0;
            ball.y = brick.y + Math.sign(ball.y - brick.y) * (halfHeight + ball.radius);
        }

        updateUI();           // 점수와 남은 벽돌 수 갱신
        break;
    }
}

// 남아 있는 벽돌 개수 계산
function countRemainingBricks()
{
    var count = 0;
    for (var i = 0; i < bricks.length; i++) if (bricks[i].active) count++;
    return count;
}

// 공 이동 및 게임 상태 갱신
function updateBall(deltaTime)
{
    // 게임이 시작되지 않았거나 일시 정지 및 종료 상태라면 이동 중단
    if (!gameStarted || gamePaused || gameOver || gameWon) return;

    // 공의 위치 갱신
    ball.x += ball.vx * deltaTime;
    ball.y += ball.vy * deltaTime;

    // 충돌 여부 확인
    checkWallCollision();
    checkPaddleCollision();
    checkBrickCollision();

    // 공이 화면 아래쪽으로 떨어졌는지 확인
    if (ball.y - ball.radius < -1.0)
    {
        lives = Math.max(0, lives - 1);                                         // 목숨 감소
        gameStarted = false;
        gamePaused = false;
        updateUI();

        if (lives === 0)                                                        // 목숨이 0이면 게임 오버 처리
        {
            gameOver = true;
            document.getElementById("message").textContent = "GAME OVER! 재시작 버튼을 눌러주세요.";
        }
        else                                                                    // 목숨이 남아 있다면 공을 초기 위치로 되돌림
        {
            resetBall();
            document.getElementById("message").textContent = "목숨이 줄었습니다. 게임 시작 버튼을 눌러주세요.";
        }
        return;
    }

    // 남은 벽돌이 없다면 게임 승리 처리
    if (countRemainingBricks() === 0)
    {
        gameWon = true;
        gameStarted = false;
        document.getElementById("message").textContent = "YOU WIN! 모든 벽돌을 제거했습니다.";
    }
}

// 공의 위치와 이동 속도를 초기 상태로 설정
function resetBall()
{                 
    ball.x = paddle.x;
    ball.y = -0.72;
    ball.vx = 0.48;
    ball.vy = 0.60;
}

// 점수, 목숨, 남은 벽돌 수 갱신
function updateUI()
{
    document.getElementById("score").textContent = score;
    document.getElementById("lives").textContent = lives;
    document.getElementById("remaining").textContent = countRemainingBricks();
}

// 시작, 일시 정지, 재시작 제어
function startGame()
{
    // 게임 종료 또는 승리 상태에서는 시작할 수 없도록 제한
    if (gameOver || gameWon) return;
    gameStarted = true;
    gamePaused = false;
    document.getElementById("message").textContent = "게임 진행 중!";
}

function pauseGame()
{
    // 게임이 시작되지 않았거나 종료된 상태에서는 일시 정지 제한
    if (!gameStarted || gameOver || gameWon) return;
    gamePaused = !gamePaused;                           // 일시정지, 다시 시작 전환
    document.getElementById("message").textContent = gamePaused ? "일시 정지" : "게임 진행 중!";
}

function restartGame()
{
    // 모든 게임 진행 상태 초기화
    score = 0; lives = 3;
    gameStarted = false; gamePaused = false; gameOver = false; gameWon = false;
    keys = {};
    paddle.x = 0.0;
    resetBall();
    createBricks();
    updateUI();
    document.getElementById("message").textContent = "게임 시작 버튼을 누르세요.";
}

// 프레임 계산 및 화면 렌더링
function render(now)
{
    var currentTime = now || performance.now();                                                         // 현재 프레임 시간 계산
    if (!lastTime) lastTime = currentTime;                                                              // 최초 실행 시 이전 프레임 시간 설정
    var deltaTime = Math.min((currentTime - lastTime) / 1000.0, 0.033);                                 // 프레임 간 시간 차이(최대 33ms로 제한)
    lastTime = currentTime;

    // 패들과 공의 위치 갱신
    updatePaddle(deltaTime);
    updateBall(deltaTime);

    gl.clear(gl.COLOR_BUFFER_BIT);
    drawRectangle(paddle.x, paddle.y, paddle.width, paddle.height, vec4(0.2, 0.65, 1.0, 1.0));
    drawCircle(ball.x, ball.y, ball.radius, vec4(1.0, 1.0, 1.0, 1.0));

    for (var i = 0; i < bricks.length; i++)                                                             // 활성화된 벽돌만 화면에 렌더링
    {
        if (bricks[i].active) drawRectangle(bricks[i].x, bricks[i].y, bricks[i].width, bricks[i].height, bricks[i].color);
    }

    requestAnimFrame(render);
}