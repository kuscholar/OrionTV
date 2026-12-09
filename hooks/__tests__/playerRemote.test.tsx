import React from 'react';
import renderer,{act} from 'react-test-renderer';
import {useTVEventHandler,TVEventControl} from 'react-native';
import usePlayerStore from '@/stores/playerStore';
import {useTVRemoteHandler} from '../useTVRemoteHandler';
jest.mock('react-native',()=>({useTVEventHandler:jest.fn(),Platform:{OS:'ios',isTV:true},
 Dimensions:{get:()=>({width:1000})},TVEventControl:{enableTVPanGesture:jest.fn(),disableTVPanGesture:jest.fn()}}));
jest.mock('expo-router',()=>({useFocusEffect:(callback:()=>void)=>require('react').useEffect(callback,[callback])}));
jest.mock('@/stores/playerStore',()=>({__esModule:true,default:Object.assign(jest.fn(),{getState:jest.fn()})}));
const setShowControls=jest.fn(),seek=jest.fn(),togglePlayPause=jest.fn(),previewScrub=jest.fn(),cancelScrub=jest.fn(),setTimelineFocused=jest.fn();
function Harness({enabled=true}){useTVRemoteHandler(enabled);return null;}
function event(eventType:string,body?:any,eventKeyAction=1){const calls=(useTVEventHandler as jest.Mock).mock.calls;act(()=>calls[calls.length-1][0]({eventType,body,eventKeyAction}));}
beforeEach(()=>{jest.useFakeTimers();jest.clearAllMocks();});
afterEach(()=>jest.useRealTimers());
function mount(extra={},enabled=true){
 const state={showControls:false,showEpisodeModal:false,showSourceModal:false,showSpeedModal:false,
  status:{isLoaded:true,isPlaying:true,shouldPlay:true,positionMillis:100000,durationMillis:1000000},
  scrubPositionMillis:null,scrubCommitting:false,timelineFocused:false,
  setShowControls,seek,togglePlayPause,previewScrub,cancelScrub,setTimelineFocused,...extra};
 (usePlayerStore as unknown as jest.Mock).mockReturnValue(state);
 (usePlayerStore.getState as jest.Mock).mockImplementation(()=>state);
 let tree:renderer.ReactTestRenderer;act(()=>{tree=renderer.create(<Harness enabled={enabled}/>);});
 return {state,close:()=>act(()=>tree.unmount())};
}
const paused={isLoaded:true,isPlaying:false,shouldPlay:false,positionMillis:100000,durationMillis:1000000};
test('confirmation reveals controls without also toggling playback',()=>{const h=mount();event('select');expect(setShowControls).toHaveBeenCalledWith(true);expect(togglePlayPause).not.toHaveBeenCalled();h.close();});
test('visible controls use left/right for focus instead of seeking',()=>{const h=mount({showControls:true});event('right');event('left');expect(seek).not.toHaveBeenCalled();h.close();});
test.each(['showEpisodeModal','showSourceModal','showSpeedModal'])('%s blocks background actions and auto-hide',flag=>{const h=mount({showControls:true,[flag]:true});event('right');event('select');act(()=>jest.advanceTimersByTime(6000));expect(seek).not.toHaveBeenCalled();expect(setShowControls).not.toHaveBeenCalled();h.close();});
test('controls hide while playing but stay visible when paused',()=>{
 const playing=mount({showControls:true});act(()=>jest.advanceTimersByTime(6000));expect(setShowControls).toHaveBeenCalledWith(false);playing.close();
 jest.clearAllMocks();const h=mount({status:paused,showControls:true});act(()=>jest.advanceTimersByTime(6000));
 expect(setShowControls).toHaveBeenCalledWith(true);expect(setShowControls).not.toHaveBeenCalledWith(false);
 expect(TVEventControl.enableTVPanGesture).toHaveBeenCalled();h.close();expect(TVEventControl.disableTVPanGesture).toHaveBeenCalled();
});
test('paused horizontal pan previews cumulatively, supports reversal and does not seek on finger release',()=>{
 const h=mount({status:paused,showControls:true});
 event('pan',{state:'Began',x:0,y:0});event('pan',{state:'Changed',x:100,y:1});event('pan',{state:'Changed',x:200,y:1});
 expect(previewScrub.mock.calls.map(c=>c[0])).toEqual([200000,300000]);
 event('pan',{state:'Ended',x:0,y:0});expect(previewScrub).toHaveBeenLastCalledWith(100000);
 expect(seek).not.toHaveBeenCalled();expect(togglePlayPause).not.toHaveBeenCalled();h.close();
});
test('vertical swipes and buffering never start timeline preview',()=>{
 const h=mount({status:paused});event('pan',{state:'Began',x:0,y:0});event('pan',{state:'Ended',x:10,y:100});
 expect(previewScrub).not.toHaveBeenCalled();h.close();
 const buffering=mount({status:{...paused,shouldPlay:true}});event('pan',{state:'Began',x:0,y:0});event('pan',{state:'Ended',x:100,y:0});
 expect(previewScrub).not.toHaveBeenCalled();buffering.close();
});
test('timeline arrows fine tune while hardware play confirms once',()=>{
 const h=mount({status:paused,showControls:true,timelineFocused:true,scrubPositionMillis:200000});
 event('right',undefined,0);expect(previewScrub).not.toHaveBeenCalled();
 event('right');expect(previewScrub).toHaveBeenCalledWith(210000);event('select');expect(togglePlayPause).not.toHaveBeenCalled();
 event('playPause',undefined,0);event('playPause');expect(togglePlayPause).toHaveBeenCalledTimes(1);h.close();
});
test('disabled and unmounted screens cannot consume remote pans',()=>{
 const h=mount({status:paused},false);event('pan',{state:'Began',x:0,y:0});event('pan',{state:'Ended',x:100,y:0});
 expect(TVEventControl.enableTVPanGesture).not.toHaveBeenCalled();expect(previewScrub).not.toHaveBeenCalled();h.close();
 event('playPause');expect(togglePlayPause).not.toHaveBeenCalled();
});

test('Menu is handled only by the screen BackHandler, not twice by the global listener',()=>{
 const h=mount({status:paused,showControls:true,scrubPositionMillis:200000});event('menu');
 expect(cancelScrub).not.toHaveBeenCalled();expect(setShowControls).not.toHaveBeenCalledWith(false);h.close();
});
